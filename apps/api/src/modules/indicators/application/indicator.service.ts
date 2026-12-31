import type { Bar, BarsResponse, IndicatorChartInputs, IndicatorInputValues, IndicatorComputeRequest, IndicatorDefinition, IndicatorResult, IndicatorSpec, Interval } from '@aitrader/contracts';
import { NotFoundError, ValidationError } from '../../../shared/errors';
import type { MarketDataService } from '../../market-data/application/index';
import { BUILTINS, findBuiltin, findBuiltinByRef } from '../domain/catalog';
import { InvalidIndicatorInputError, UnknownIndicatorError } from '../domain/errors';
import { resolveInputs, type ResolvedInputs } from '../domain/inputs';
import { shiftByOffset } from '../domain/offset';
import { IndicatorStream } from './indicator-stream';
import type { IndicatorInstance, IndicatorProgram, PlotColors, PlotValues, RuntimeContext } from './ports/indicator-runtime';
import type { ScriptInspector } from './ports/script-inspector';
import type { RuntimeResolver } from './runtime-resolver';
import { SourcedInstance } from './sourced-instance';
import { resolveChain, type ChainNode } from './source-chain';

const MAX_BARS = 5000;
const PINE_WARMUP = 500;

/** A Pine script as described by the runtime, with the caller's inputs resolved against it. */
interface PineInfo { definition: IndicatorDefinition; inputs: ResolvedInputs }
type Pines = ReadonlyMap<ChainNode, PineInfo>;

/** Times and plot series of a computation on supplied bars. */
export interface OnBars { times: number[]; plots: Array<{ id: string; values: Array<number | null> }> }

interface Plan { program: IndicatorProgram; ref: string; /** Bars the program needs before its first value is right. */ warmup: number; offsets: Readonly<Record<string, number>>; plots: string[] | null;
  /** The inputs as resolved, with a source ref kept as the ref rather than the runtime marker. */
  inputs: IndicatorResult['inputs'] }

/** FR-IN-31: the one entry point for indicator values; REST, sockets, agent tools, alerts and backtests all call it. */
export class IndicatorService {
  constructor(private readonly market: Pick<MarketDataService, 'bars'>, private readonly runtimes: RuntimeResolver,
    private readonly timezoneOf: (instrumentId: string) => string,
    private readonly inspector: ScriptInspector | undefined, private readonly formingSince: (page: BarsResponse) => number | null) {}

  list(): IndicatorDefinition[] { return BUILTINS.map(b => b.definition); }

  /** Throws when the built-in is unknown or an input is out of bounds; nothing is computed. */
  checkInputs(id: string, inputs: IndicatorChartInputs): void { domain(() => { const builtin = findBuiltin(id); builtin.check?.(resolveInputs(builtin.definition.inputs, inputs)); }); }

  get(ref: string): IndicatorDefinition { return domain(() => findBuiltinByRef(ref)).definition; }

  /** A built-in's Pine source, which users can read and fork. */
  source(ref: string): string { return domain(() => findBuiltinByRef(ref)).pine; }

  /** A Pine script's definition: its `input.*` calls become inputs, so the settings dialog works for it like for a built-in. */
  async describe(source: string): Promise<IndicatorDefinition> {
    if (!this.inspector) throw new ValidationError('Pine scripts cannot run yet', { reason: 'UNSUPPORTED' });
    return this.inspector.inspect(source);
  }

  async compute(request: IndicatorComputeRequest): Promise<IndicatorResult> {
    const { result, stream } = await this.open(request);
    stream.close();
    return result;
  }

  /**
   * A built-in on bars the caller already holds (scans): the native runtime, no market data read. Plots are shifted by the indicator's offsets like
   * compute(); time zone and interval only matter to session-based indicators such as VWAP.
   */
  async computeOnBars(spec: { id: string; inputs: IndicatorInputValues }, bars: readonly Bar[], context: { interval?: Interval; timezone?: string } = {}): Promise<OnBars> {
    const interval = context.interval ?? '1D';
    const { program, offsets, plots } = plan({ spec: { kind: 'builtin', id: spec.id, inputs: spec.inputs }, label: spec.id }, interval, new Map());
    const instance = this.runtimes.resolve(program).create(program, { instrumentId: 'ADHOC:BARS', interval, timezone: context.timezone ?? 'UTC' });
    try {
      const rows = await instance.seed(bars);
      return { times: bars.map(b => b.time), plots: (plots ?? []).map(id => ({ id, values: shiftByOffset(rows.map(row => row[id] ?? null), offsets[id] ?? 0) })) };
    } finally { instance.close(); }
  }

  /** Computes the range, then keeps the instance for live updates from saved state. The caller closes the stream. */
  async open(request: IndicatorComputeRequest): Promise<{ result: IndicatorResult; stream: IndicatorStream }> {
    const chain = resolveChain(request);
    const pines = await this.inspectPines(chain);
    const { program, ref, offsets, plots, inputs } = plan(chain, request.interval, pines);
    const warmup = chainWarmup(chain, request.interval, pines);
    const { limit, before } = request.range;
    const page = await this.market.bars(request.symbol, request.interval, before === undefined ? { latest: true } : { before },
      Math.min(MAX_BARS, limit + warmup + Math.max(0, ...Object.values(offsets))));
    const instance = this.instantiate(chain, pines, { instrumentId: page.resolvedId, interval: request.interval, timezone: this.timezoneOf(page.resolvedId) });
    let rows: PlotValues[];
    try { rows = await instance.seed(page.bars); } catch (error) { instance.close(); throw error; }
    const ids = plots ?? Object.keys(rows[0] ?? {});
    const times = page.bars.map(b => b.time);
    const from = Math.max(0, times.length - limit);
    const drawings = this.drawings(program, page, rows, times[from]);
    const colors = instance.colors ?? [];
    const coloured = ids.filter(id => coloursDiffer(id, rows, colors));
    const result: IndicatorResult = {
      instrumentId: page.instrumentId, resolvedId: page.resolvedId, interval: request.interval, ref, inputs,
      times: times.slice(from), status: page.status, ...(instance.reason === undefined ? {} : { reason: instance.reason }),
      ...(drawings && { drawings }),
      plots: ids.map(id => ({ id, values: shiftByOffset(rows.map(row => row[id] ?? null), offsets[id] ?? 0).slice(from),
        ...(coloured.includes(id) && { colors: shiftByOffset(colors.map(row => row[id] ?? null), offsets[id] ?? 0).slice(from) }) })),
    };
    // A live point on an offset plot comes from another bar, whose colour the stream doesn't hold.
    const live = coloured.filter(id => (offsets[id] ?? 0) === 0);
    return { result, stream: new IndicatorStream(instance, ids, offsets, { times, rows }, times.at(-1), live) };
  }

  /** Found on closed bars only, so a forming bar confirms nothing; lines starting before the returned range are left out. */
  private drawings(program: IndicatorProgram, page: BarsResponse, rows: PlotValues[], start = Infinity): IndicatorResult['drawings'] {
    if (program.kind !== 'builtin' || !program.builtin.drawings) return undefined;
    const forming = this.formingSince(page);
    const closed = forming === null ? page.bars : page.bars.filter(b => b.time < forming);
    return program.builtin.drawings(closed, id => rows.slice(0, closed.length).map(row => row[id] ?? null), program.inputs).filter(d => d.from.time >= start);
  }

  /** The chain's instances, each parent feeding its child; closing the top one closes them all. */
  private instantiate(node: ChainNode, pines: Pines, context: RuntimeContext): IndicatorInstance {
    const { program } = plan(node, context.interval, pines);
    const child = this.runtimes.resolve(program).create(program, context);
    if (!node.parent) return child;
    try { return new SourcedInstance(child, this.instantiate(node.parent.node, pines, context), node.parent.ref.plot); } catch (error) { child.close(); throw error; }
  }

  /** Pine scripts in the chain, described by the runtime; a script that cannot be described fails here, before any bars are read. */
  private async inspectPines(chain: ChainNode): Promise<Pines> {
    const infos = new Map<ChainNode, PineInfo>();
    for (let node: ChainNode | undefined = chain; node; node = node.parent?.node) {
      if (node.spec.kind !== 'pine' || !this.inspector) continue;
      const definition = await this.inspector.inspect(node.spec.source);
      const raw = node.spec.inputs;
      infos.set(node, { definition, inputs: domain(() => resolveInputs(definition.inputs, raw)) });
    }
    return infos;
  }
}

/** One constant colour is left to the user's style; bars without a value don't count. */
function coloursDiffer(id: string, rows: readonly PlotValues[], colors: readonly PlotColors[]): boolean {
  return new Set(colors.filter((_, i) => (rows[i]?.[id] ?? null) !== null).map(row => row[id] ?? null)).size > 1;
}

/** A chain needs the parent converged before the child starts, so the warm-ups add up. */
function chainWarmup(node: ChainNode, interval: Interval, pines: Pines): number {
  return plan(node, interval, pines).warmup + (node.parent ? chainWarmup(node.parent.node, interval, pines) : 0);
}

function plan(node: ChainNode, interval: Interval, pines: Pines): Plan {
  const spec: IndicatorSpec = node.spec;
  if (spec.kind === 'pine') {
    const info = pines.get(node);
    return { program: { kind: 'pine', source: spec.source, inputs: info?.inputs ?? spec.inputs }, ref: info?.definition.ref ?? 'pine', warmup: PINE_WARMUP, offsets: {},
      plots: info?.definition.plots.map(p => p.id) ?? null, inputs: info?.inputs ?? spec.inputs };
  }
  const builtin = domain(() => findBuiltin(spec.id, spec.version));
  const inputs = domain(() => {
    const resolved = resolveInputs(builtin.definition.inputs, spec.inputs);
    builtin.check?.(resolved);
    return resolved;
  });
  const shared = typeof inputs.offset === 'number' ? inputs.offset : 0;
  const own = builtin.plotOffsets?.(inputs) ?? {};
  const plots = builtin.definition.plots.map(p => p.id);
  return { program: { kind: 'builtin', builtin, inputs }, ref: builtin.definition.ref, warmup: builtin.warmup(inputs, interval),
    offsets: Object.fromEntries(plots.map(id => [id, shared + (own[id] ?? 0)])), plots,
    inputs: node.parent ? { ...inputs, [node.parent.inputId]: node.parent.ref } : inputs };
}

function domain<T>(run: () => T): T {
  try { return run(); } catch (error) {
    if (error instanceof UnknownIndicatorError) throw new NotFoundError(error.message, { ref: error.ref });
    if (error instanceof InvalidIndicatorInputError) throw new ValidationError(error.message, { input: error.input });
    throw error;
  }
}
