import type { Alert } from '../domain/alert';
import { evaluate, type Observation } from '../domain/evaluate';
import type { TickPaths } from './ports';
import type { Readers } from './readers';

export type Fired = NonNullable<ReturnType<typeof evaluate>['fire']>;

/** One alert's result of a run; `after === before` means there is nothing to save. */
export interface Outcome { before: Alert; after: Alert; fires: Fired[]; caughtUp: boolean; publish: boolean;
  /** The stored minutes since the alert's cursor were read. */ replay?: boolean }

export interface RunContext {
  readers: Readers;
  tick: TickPaths;
  now: number;
  signal: AbortSignal;
  warn: (message: string) => void;
}

/** A tick alert only reaches the minute job when the live path has gone quiet, so what it fires was missed. */
const outcome = (ctx: RunContext, before: Alert, after: Alert, fires: Fired[]): Outcome => {
  const onTick = ctx.tick.pathOf(before.id) === 'tick';
  return { before, after, fires, caughtUp: onTick, publish: false };
};

export function observed(ctx: RunContext, alert: Alert, obs: Observation): Outcome {
  const { alert: next, fire } = evaluate(alert, obs, ctx.now);
  return outcome(ctx, alert, { ...next, lastCheckedAt: ctx.now }, fire ? [fire] : []);
}

export const replayed = (ctx: RunContext, before: Alert, after: Alert, fires: Fired[]): Outcome => ({ ...outcome(ctx, before, after, fires), replay: true });

export const unread = (ctx: RunContext, alerts: Alert[]): Outcome[] =>
  alerts.map(a => outcome(ctx, a, a.waiting ? a : { ...a, waiting: true }, []));

export const failed = (ctx: RunContext, alerts: Alert[], message: string): Outcome[] =>
  alerts.map(a => outcome(ctx, a, a.lastError === message ? a : { ...a, lastError: message }, []));
