import { messageOf } from '../../../shared/errors';
import { groupAlerts, type Group } from './grouping';
import { observed, unread, type Outcome, type RunContext } from './outcome';
import type { AlertChanges, AlertStore, FireSink, TickPaths } from './ports';
import type { Readers } from './readers';

/** Groups read at once, so one slow vendor does not hold up the rest of the run. */
const PARALLEL_GROUPS = 8;

export interface RunResult { groups: number; fired: number; ms: number }
export interface EvaluatorHooks { changes: AlertChanges; warn: (message: string) => void }

/** Checks every active alert the live path is not handling; safe to run twice. */
export class MinuteEvaluator {
  constructor(private readonly store: Pick<AlertStore, 'active' | 'saveEvaluation'>, private readonly readers: Readers,
    private readonly firer: FireSink, private readonly tick: TickPaths, private readonly clock: () => number, private readonly hooks: EvaluatorHooks) {}

  async run(signal: AbortSignal): Promise<RunResult> {
    const now = this.clock();
    const ctx: RunContext = { readers: this.readers, tick: this.tick, now, signal, warn: this.hooks.warn };
    const active = await this.store.active();
    let fired = await this.commit(active.filter(a => now >= a.expiresAt).map(a => observed(ctx, a, { kind: 'none' })));
    const groups = groupAlerts(ctx, active.filter(a => now < a.expiresAt));
    for (let i = 0; i < groups.length; i += PARALLEL_GROUPS) {
      signal.throwIfAborted();
      const results = await Promise.all(groups.slice(i, i + PARALLEL_GROUPS).map(g => this.judge(ctx, g)));
      fired += await this.commit(results.flat());
    }
    return { groups: groups.length, fired, ms: this.clock() - now };
  }

  private async judge(ctx: RunContext, group: Group): Promise<Outcome[]> {
    try {
      return await group.judge(ctx, group.alerts);
    } catch (error) {
      ctx.signal.throwIfAborted();
      ctx.warn(`alerts: ${group.name} could not be read: ${messageOf(error)}`);
      return unread(ctx, group.alerts);
    }
  }

  private async commit(outcomes: Outcome[]): Promise<number> {
    let fired = 0;
    for (const outcome of outcomes) {
      if (outcome.after === outcome.before) continue;
      try {
        fired += await this.deliver(outcome);
      } catch (error) {
        this.hooks.warn(`alert ${outcome.before.id} result not saved or delivered: ${messageOf(error)}`);
      }
    }
    return fired;
  }

  /**
   * Fires before saving: a failed delivery leaves the alert unsaved, so the next run fires it again, and the fire key makes a repeat harmless.
   */
  private async deliver({ before, after, fires, caughtUp, publish }: Outcome): Promise<number> {
    let fired = 0;
    for (const fire of fires) {
      try {
        if (await this.firer.fire(after, fire, { caughtUp })) fired += 1;
      } catch (error) {
        this.hooks.warn(`alert ${before.id} fire not delivered, will retry: ${messageOf(error)}`);
        return fired;
      }
    }
    if (await this.store.saveEvaluation(after, before.updatedAt) && publish) {
      await this.hooks.changes.publish({ userId: after.userId, alertId: after.id });
    }
    return fired;
  }
}
