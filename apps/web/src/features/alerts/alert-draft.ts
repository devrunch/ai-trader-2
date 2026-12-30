import {
  ALERT_FREQUENCIES, UserAlertCreateSchema, type AlertCondition, type AlertExpiry, type AlertFrequency, type CrossDirection, type DivergenceKind,
  type IndicatorDefinition, type IndicatorInputDef, type IndicatorInputValues, type Interval, type UserAlert, type UserAlertCreate,
} from '@aitrader/contracts';
import type { ConditionKind } from './labels';

export const MACD_INPUTS = ['fastLength', 'slowLength', 'signalLength', 'oscillatorMaType', 'signalMaType', 'source'];
export const MARKETS = ['all', 'india', 'us', 'forex', 'commodities', 'crypto'] as const;

/** What the form holds; numbers stay text until the alert is built. A null symbol or interval follows the chart. */
export interface Draft {
  kind: ConditionKind; symbol: string | null; interval: Interval | null; direction: CrossDirection; level: string;
  mode: 'enters' | 'exits'; low: string; high: string; percent: string; minutes: string;
  indicatorId: string; plot: string; otherPlot: string; value: string; inputs: Record<string, string | boolean>;
  /** Divergence settings the form does not show, taken from the chart's indicator. */
  divergence: IndicatorInputValues;
  kinds: DivergenceKind[]; market: (typeof MARKETS)[number]; symbols: string; keywords: string; newsImpact: 'high' | 'medium' | 'low';
  countries: string; title: string; eventImpact: 'High' | 'Medium' | 'Low'; afterMinutes: string;
  /** Null until chosen: the kind's usual one applies. */
  frequency: AlertFrequency | null; expiry: AlertExpiry; note: string; sound: boolean; email: boolean;
}

export const EMPTY_DRAFT: Draft = {
  kind: 'price-cross', symbol: null, interval: null, direction: 'up', level: '', mode: 'enters', low: '', high: '', percent: '', minutes: '15',
  indicatorId: '', plot: '', otherPlot: '', value: '', inputs: {}, divergence: {}, kinds: ['regular-bullish'], market: 'all', symbols: '', keywords: '', newsImpact: 'medium',
  countries: '', title: '', eventImpact: 'High', afterMinutes: '5', frequency: null, expiry: '30d', note: '', sound: true, email: false,
};

const text = (value: number | undefined): string => (value === undefined ? '' : String(value));
const stringInputs = (values: IndicatorInputValues): Draft['inputs'] =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'boolean' ? v : String(v)]));

function conditionDraft(c: AlertCondition): Partial<Draft> {
  switch (c.kind) {
    case 'price-cross': return { direction: c.direction, level: text(c.level) };
    case 'price-range': return { mode: c.mode, low: text(c.low), high: text(c.high) };
    case 'price-move': return { direction: c.direction, percent: text(c.percent), minutes: text(c.minutes) };
    case 'indicator-value': return { indicatorId: c.indicator.id, inputs: stringInputs(c.indicator.inputs), plot: c.plot ?? '', direction: c.direction, value: text(c.value) };
    case 'indicator-plots': return { indicatorId: c.indicator.id, inputs: stringInputs(c.indicator.inputs), plot: c.plot, otherPlot: c.otherPlot, direction: c.direction };
    case 'price-indicator': return { indicatorId: c.indicator.id, inputs: stringInputs(c.indicator.inputs), plot: c.plot ?? '', direction: c.direction };
    case 'macd-divergence': return { kinds: c.kinds, inputs: stringInputs(c.macd) };
    case 'news': return { market: MARKETS.find(m => m === c.markets[0]) ?? 'all', symbols: c.symbols.join(', '), keywords: c.keywords.join(', '), newsImpact: c.minImpact };
    case 'event': return { countries: c.countries.join(', '), title: c.title ?? '', eventImpact: c.minImpact, afterMinutes: text(c.afterMinutes) };
  }
}

export function draftOf(alert: UserAlert): Draft {
  const c = alert.condition;
  return { ...EMPTY_DRAFT, ...conditionDraft(c), kind: c.kind, symbol: 'symbol' in c ? c.symbol : null, interval: 'interval' in c ? c.interval ?? null : null,
    frequency: alert.frequency, expiry: alert.expiry, note: alert.note ?? '', sound: alert.channels.sound, email: alert.channels.email };
}

/** Per-bar frequencies need candles, which moves, divergences, news and events do not offer. */
export const frequenciesFor = (kind: ConditionKind): readonly AlertFrequency[] =>
  (kind === 'price-move' || kind === 'macd-divergence' || kind === 'news' || kind === 'event' ? ['once', 'every-time'] : ALERT_FREQUENCIES);
export function frequencyOf({ kind, frequency }: Draft): AlertFrequency {
  if (frequency && frequenciesFor(kind).includes(frequency)) return frequency;
  // A news or event alert is a standing watch: it repeats unless told otherwise.
  return kind === 'news' || kind === 'event' ? 'every-time' : 'once';
}
export const perBar = (frequency: AlertFrequency): boolean => frequency === 'once-per-bar' || frequency === 'once-per-bar-close';

export interface IndicatorChoice { definition: IndicatorDefinition | undefined; choices: IndicatorDefinition[]; plot: string; otherPlot: string }

export function indicatorChoice(draft: Draft, catalog: IndicatorDefinition[]): IndicatorChoice {
  const choices = draft.kind === 'indicator-plots' ? catalog.filter(d => d.plots.length > 1) : catalog;
  const definition = choices.find(d => d.id === draft.indicatorId) ?? choices[0];
  const plots = definition?.plots ?? [];
  const plot = (plots.find(p => p.id === draft.plot) ?? plots[0])?.id ?? '';
  const otherPlot = (plots.find(p => p.id === draft.otherPlot) ?? plots.find(p => p.id !== plot))?.id ?? '';
  return { definition, choices, plot, otherPlot };
}

const num = (value: string): number => (value.trim() === '' ? Number.NaN : Number(value));
const list = (value: string): string[] => value.split(',').map(s => s.trim()).filter(Boolean);

/** Only the inputs the user set; the server fills the rest with the indicator's defaults. */
function inputValues(draft: Draft, defs: readonly IndicatorInputDef[]): IndicatorInputValues {
  const values: IndicatorInputValues = {};
  for (const def of defs) {
    const raw = draft.inputs[def.id];
    if (raw === undefined || raw === '') continue;
    values[def.id] = typeof raw === 'string' && (def.type === 'int' || def.type === 'float') ? Number(raw) : raw;
  }
  return values;
}

export interface BuildContext { symbol: string; interval: Interval; catalog: IndicatorDefinition[]; base: AlertCondition | undefined }

/** Invalid until the catalogue is in, so an edit cannot save an alert without its settings. */
function onIndicator(draft: Draft, { catalog }: BuildContext, symbol: string, interval: Interval) {
  const { definition, plot, otherPlot } = indicatorChoice(draft, catalog);
  const several = (definition?.plots.length ?? 0) > 1;
  return { common: { symbol, interval, indicator: { id: definition?.id ?? '', inputs: definition ? inputValues(draft, definition.inputs) : {} } },
    plot: several ? plot : undefined, otherPlot };
}

/** Settings the form does not show are kept from the alert being edited. */
function condition(draft: Draft, context: BuildContext): unknown {
  const symbol = draft.symbol ?? context.symbol;
  const interval = draft.interval ?? context.interval;
  const base = context.base?.kind === draft.kind ? context.base : undefined;
  const barInterval = perBar(frequencyOf(draft)) ? interval : base && 'interval' in base ? base.interval : undefined;
  switch (draft.kind) {
    case 'price-cross': return { kind: draft.kind, symbol, direction: draft.direction, level: num(draft.level), interval: barInterval };
    case 'price-range': return { kind: draft.kind, symbol, mode: draft.mode, low: num(draft.low), high: num(draft.high), interval: barInterval };
    case 'price-move': return { kind: draft.kind, symbol, direction: draft.direction, percent: num(draft.percent), minutes: num(draft.minutes) };
    case 'indicator-value': {
      const { common, plot } = onIndicator(draft, context, symbol, interval);
      return { kind: draft.kind, ...common, plot, direction: draft.direction, value: num(draft.value) };
    }
    case 'indicator-plots': {
      const { common, plot, otherPlot } = onIndicator(draft, context, symbol, interval);
      return { kind: draft.kind, ...common, plot, otherPlot, direction: draft.direction };
    }
    case 'price-indicator': {
      const { common, plot } = onIndicator(draft, context, symbol, interval);
      return { kind: draft.kind, ...common, plot, direction: draft.direction };
    }
    case 'macd-divergence': {
      const defs = context.catalog.find(d => d.id === 'macd')?.inputs.filter(d => MACD_INPUTS.includes(d.id)) ?? [];
      const macd = { ...(base?.kind === 'macd-divergence' ? base.macd : {}), ...inputValues(draft, defs) };
      return { ...base, ...draft.divergence, kind: draft.kind, symbol, interval, kinds: draft.kinds, macd };
    }
    case 'news': {
      const markets = base?.kind === 'news' && base.markets[0] === draft.market ? base.markets : [draft.market];
      return { ...base, kind: draft.kind, markets, symbols: list(draft.symbols).map(s => s.toUpperCase()), keywords: list(draft.keywords), minImpact: draft.newsImpact };
    }
    case 'event': return { ...base, kind: draft.kind, countries: list(draft.countries).map(c => c.toUpperCase()), title: draft.title.trim() || undefined,
      minImpact: draft.eventImpact, afterMinutes: num(draft.afterMinutes) };
  }
}

/** The request body, or null while the form is incomplete or out of range. */
export function buildAlert(draft: Draft, context: BuildContext): UserAlertCreate | null {
  const parsed = UserAlertCreateSchema.safeParse({
    condition: condition(draft, context), frequency: frequencyOf(draft), expiry: draft.expiry,
    note: draft.note.trim() || undefined, channels: { sound: draft.sound, email: draft.email },
  });
  return parsed.success ? parsed.data : null;
}
