import { messageOf } from '../../../shared/errors';
import type { Alert } from '../domain/alert';
import { evaluate } from '../domain/evaluate';
import { isTickCondition } from '../domain/limits';
import type { Fired } from './outcome';
import type { AlertChange, AlertStore, FireSink, LiveBarUpdate, LivePriceFeed, TickPaths } from './ports';
import { alertBarTime } from './price-replay';
import type { Readers } from './readers';
import { advance, type Moved } from './tick-bar';
import { TickLeases, type Lease } from './tick-leases';

interface TickWatcherEnv { clock: () => number; warn: (message: string) => void }

/** A forming bar must not decide a bar-close alert, so those stay with the minute job. */
const tickable = (a: Alert): boolean => a.state === 'active' && a.frequency !== 'once-per-bar-close' && isTickCondition(a.condition);
const symbolOf = ({ condition }: Alert): string => 'symbol' in condition ? condition.symbol : '';
const oldestFirst = (a: Alert, b: Alert): number => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

/** A change worth a write; `lastValue` alone moves on every update. */
const differs = (a: Alert, b: Alert): boolean =>
  a.state !== b.state || a.eval.side !== b.eval.side || a.waiting !== b.waiting || a.lastError !== b.lastError;

/** Judges price-level alerts on every live bar update; safe to reload at any time. */
export class TickWatcher implements TickPaths {
  private readonly held = new Map<string, Alert>();
  /** Alert id to symbol, for alerts on the tick path. */
  private readonly ticked = new Map<string, string>();
  private bySymbol = new Map<string, string[]>();
  private capped = new Set<string>();
  /** Alert id to the market time it was judged through. */
  private readonly judged = new Map<string, number>();
  /** Fired or changed in memory but not yet stored. */
  private readonly unsaved = new Set<string>();
  /** Alert id to when it began waiting for a replay; it is not judged live until then. */
  private readonly pending = new Map<string, number>();
  private loaded = false;
  private readonly leases: TickLeases;
  private mutations: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(private readonly store: Pick<AlertStore, 'active' | 'get' | 'saveEvaluation'>, feed: LivePriceFeed, private readonly firer: FireSink,
    private readonly minutes: Pick<Readers['minutes'], 'barTime'>, private readonly tickSymbolsPerUser: number, private readonly env: TickWatcherEnv) {
    this.leases = new TickLeases(feed, { gate: () => this.mutations, update: (s, l, u) => this.update(s, l, u),
      gap: s => { this.gapOn(s); }, warn: env.warn });
  }

  start(): Promise<void> {
    this.stopped = false;
    this.loaded = false;
    return this.reload();
  }

  reload(): Promise<void> {
    return this.mutate(async () => {
      if (this.stopped) return;
      const rows = (await this.store.active()).filter(tickable);
      const ids = new Set(rows.map(a => a.id));
      for (const id of this.held.keys()) if (!ids.has(id)) this.forget(id);
      for (const alert of rows) this.hold(alert);
      // What traded while the process was down is only in the stored minutes; any replay covers it.
      if (!this.loaded) for (const id of ids) this.pending.set(id, 0);
      this.loaded = true;
      await this.sync();
    });
  }

  changed({ userId, alertId }: AlertChange): Promise<void> {
    return this.mutate(async () => {
      if (this.stopped) return;
      await this.refetch(userId, alertId);
      await this.resync();
    });
  }

  replayDone(userId: string, alertId: string, readAt: number): Promise<void> {
    const since = this.pending.get(alertId);
    // A replay read before a later gap does not cover it.
    if (since === undefined || readAt < since) return Promise.resolve();
    return this.mutate(async () => {
      if (this.stopped) return;
      await this.refetch(userId, alertId);
      this.pending.delete(alertId);
      await this.resync();
    });
  }

  pathOf(alertId: string): 'tick' | 'minute' {
    return this.ticked.has(alertId) ? 'tick' : 'minute';
  }

  overCap(alertId: string): boolean {
    return this.capped.has(alertId);
  }

  lastUpdateAt(alertId: string): number | null {
    const symbol = this.ticked.get(alertId);
    return symbol === undefined || this.pending.has(alertId) ? null : this.leases.lastAt(symbol);
  }

  judgedThrough(alertId: string): number | null {
    return this.judged.get(alertId) ?? null;
  }

  stop(): Promise<void> {
    this.stopped = true;
    return this.mutate(async () => {
      for (const id of this.held.keys()) this.forget(id);
      await this.sync();
    });
  }

  /** Waits for the updates already received; later ones wait for this. */
  private mutate(work: () => Promise<void>): Promise<void> {
    const run = Promise.all([this.mutations, this.leases.idle()]).then(work);
    this.mutations = run.catch(() => undefined);
    return run;
  }

  private hold(alert: Alert): void {
    const { id, updatedAt } = alert;
    // The stored copy is behind ours until the failed save goes through.
    if (this.unsaved.has(id) && this.held.get(id)?.updatedAt === updatedAt) return;
    this.unsaved.delete(id);
    this.held.set(id, alert);
    if (this.ticked.get(id) !== symbolOf(alert)) this.ticked.delete(id);
  }

  private forget(id: string): void {
    this.held.delete(id);
    this.ticked.delete(id);
    this.judged.delete(id);
    this.unsaved.delete(id);
    this.pending.delete(id);
  }

  private gapOn(symbol: string): void {
    const now = this.env.clock();
    for (const [id, alert] of this.held) if (symbolOf(alert) === symbol) this.pending.set(id, now);
  }

  private async refetch(userId: string, id: string): Promise<void> {
    let alert: Alert | null = null;
    try {
      alert = await this.store.get(userId, id);
    } catch (error) {
      // Dropped, so a deleted alert cannot fire; the next reload brings it back.
      this.env.warn(`alert ${id} not reloaded: ${messageOf(error)}`);
    }
    if (alert && tickable(alert)) this.hold(alert);
    else this.forget(id);
  }

  /** Each user's first symbols by their oldest alert, up to the cap: alert id to symbol. */
  private chosen(): Map<string, string> {
    const perUser = new Map<string, Set<string>>();
    const out = new Map<string, string>();
    for (const alert of [...this.held.values()].sort(oldestFirst)) {
      const symbols = perUser.get(alert.userId) ?? new Set<string>();
      perUser.set(alert.userId, symbols);
      const symbol = symbolOf(alert);
      if (!symbols.has(symbol) && symbols.size >= this.tickSymbolsPerUser) continue;
      symbols.add(symbol);
      out.set(alert.id, symbol);
    }
    return out;
  }

  private async sync(): Promise<void> {
    const chosen = this.chosen();
    await this.leases.sync(new Set(chosen.values()));
    this.ticked.clear();
    this.bySymbol = new Map();
    this.capped = new Set([...this.held.keys()].filter(id => !chosen.has(id)));
    for (const [id, symbol] of chosen) {
      if (!this.leases.has(symbol)) continue;
      this.ticked.set(id, symbol);
      this.bySymbol.set(symbol, [...this.bySymbol.get(symbol) ?? [], id]);
    }
  }

  /** Alerts promoted from the minute path are read again: it may have moved their stored side. */
  private async resync(): Promise<void> {
    const before = new Set(this.ticked.keys());
    await this.sync();
    const promoted = [...this.ticked.keys()].filter(id => !before.has(id));
    await Promise.all(promoted.map(id => this.refetch(this.held.get(id)?.userId ?? '', id)));
  }

  private async update(symbol: string, lease: Lease, update: LiveBarUpdate): Promise<void> {
    const { seen, moved } = advance(lease.last, update.bar);
    lease.last = seen;
    if (moved) for (const id of this.bySymbol.get(symbol) ?? []) {
      if (this.ticked.get(id) === symbol && !this.pending.has(id)) await this.check(id, moved, update);
    }
    lease.at = this.env.clock();
  }

  private async check(id: string, moved: Moved, { seq, kind, bar }: LiveBarUpdate): Promise<void> {
    const before = this.held.get(id);
    if (!before) return;
    const now = this.env.clock();
    const barTime = alertBarTime(this.minutes, before.condition, bar.time);
    const fireKey = `s:${String(seq)}:${before.eval.side ?? 'none'}`;
    const { alert: after, fire } = evaluate(before, { kind: 'price', ...moved, barTime, closed: kind === 'closed', fireKey }, now);
    // An undelivered fire keeps the old state, so a later update finds it again.
    if (fire && !await this.deliver(after, fire)) return;
    this.held.set(id, after);
    // Inside the bar, so the replay starts with the next minute.
    const through = bar.time + 1;
    this.judged.set(id, through);
    if (fire || differs(before, after) || this.unsaved.has(id)) await this.save({ ...after, lastCheckedAt: through });
  }

  private async deliver(alert: Alert, fire: Fired): Promise<boolean> {
    try {
      await this.firer.fire(alert, fire, { caughtUp: false });
      return true;
    } catch (error) {
      this.env.warn(`alert ${alert.id} fire not delivered, will retry: ${messageOf(error)}`);
      return false;
    }
  }

  private async save(alert: Alert): Promise<void> {
    const { id, userId } = alert;
    try {
      const saved = await this.store.saveEvaluation(alert, alert.updatedAt);
      this.unsaved.delete(id);
      if (saved && alert.state === 'active') return;
      this.forget(id);
      // Not awaited: a change waits for this update to finish.
      const next = saved ? this.mutate(() => this.resync()) : this.changed({ userId, alertId: id });
      next.catch((error: unknown) => { this.env.warn(`alerts: leases not updated: ${messageOf(error)}`); });
    } catch (error) {
      this.unsaved.add(id);
      this.env.warn(`alert ${id} not saved: ${messageOf(error)}`);
    }
  }
}
