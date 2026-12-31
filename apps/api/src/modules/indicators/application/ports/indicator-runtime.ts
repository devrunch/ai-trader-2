import type { Bar, Interval } from '@aitrader/contracts';
import type { Builtin } from '../../domain/catalog';
import type { ResolvedInputs } from '../../domain/inputs';

/** One row per bar: plot id → value, `null` where Pine has `na`. */
export type PlotValues = Readonly<Record<string, number | null>>;

/** Plot id → the bar's own colour, `null` where the script gives none. */
export type PlotColors = Readonly<Record<string, string | null>>;

export type IndicatorProgram =
  | { kind: 'builtin'; builtin: Builtin; inputs: ResolvedInputs }
  | { kind: 'pine'; source: string; inputs: ResolvedInputs };

export interface RuntimeContext { instrumentId: string; interval: Interval; /** IANA zone of the instrument's exchange. */ timezone: string }

export interface IndicatorInstance {
  /** Ticks for one bar that queue behind a running one collapse into the newest: for instances too slow to compute every tick (FR-IN-30). */
  readonly latestWins?: boolean | undefined;
  /** Why some values are `na` beyond warm-up, for example no data for a `request.security` symbol (E27). */
  readonly reason?: string | undefined;
  /** Colours of the rows the last `seed` or `update` returned, in the same order; absent for runtimes that set none. */
  readonly colors?: readonly PlotColors[] | undefined;
  /** Feeds history oldest first and returns one row per bar. */
  seed(bars: readonly Bar[]): Promise<PlotValues[]>;
  /** Adds a newer bar, or with `replace` recomputes the last one, from saved state (FR-IN-6). */
  update(bar: Bar, replace: boolean): Promise<PlotValues>;
  close(): void;
}

/** FR-IN-31: native (trading-signals) and Pine (PineTS) implement this; callers never see which ran. */
export interface IndicatorRuntime {
  readonly name: string;
  supports(program: IndicatorProgram): boolean;
  create(program: IndicatorProgram, context: RuntimeContext): IndicatorInstance;
}
