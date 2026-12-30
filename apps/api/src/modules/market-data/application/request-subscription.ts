import type { SecondInterval } from '../domain/interval';
import type { SecondsLeases } from './ports/seconds-store';
import type { SubscriptionLeases } from './ports/subscription-leases';

export class RequestSubscription {
  private readonly references = new Map<string, number>();
  private readonly secondRefs = new Map<string, number>();
  private readonly adding = new Map<string, Promise<void>>();
  private readonly addingSeconds = new Map<string, Promise<void>>();
  constructor(private readonly leases: SubscriptionLeases, private readonly seconds?: SecondsLeases) {}
  /** Seconds bars are built only while a client watches that instrument at that interval. */
  async acquireSeconds(instrumentId: string, interval: SecondInterval): Promise<void> {
    const key = `${instrumentId}|${interval}`;
    await this.hold(this.secondRefs, this.addingSeconds, key, async () => this.seconds?.add(instrumentId, interval));
  }
  async releaseSeconds(instrumentId: string, interval: SecondInterval): Promise<void> {
    const key = `${instrumentId}|${interval}`;
    const count = this.secondRefs.get(key) ?? 0;
    if (count > 1) { this.secondRefs.set(key, count - 1); return; }
    if (count === 0) return;
    this.secondRefs.delete(key);
    await this.seconds?.remove(instrumentId, interval);
  }
  async acquire(instrumentId: string): Promise<void> {
    await this.hold(this.references, this.adding, instrumentId, async () => this.leases.add(instrumentId));
  }
  async release(instrumentId: string): Promise<void> {
    const count = this.references.get(instrumentId) ?? 0;
    if (count === 0) return;
    if (count > 1) { this.references.set(instrumentId, count - 1); return; }
    this.references.delete(instrumentId);
    await this.leases.remove(instrumentId);
  }
  /** Callers that join while the lease is being added share its outcome, so none believes in a lease that failed. */
  private async hold(refs: Map<string, number>, pending: Map<string, Promise<void>>, key: string, add: () => Promise<void>): Promise<void> {
    const count = refs.get(key) ?? 0;
    refs.set(key, count + 1);
    if (count > 0) return pending.get(key);
    const added = add();
    pending.set(key, added);
    // A release while pending lets a newer add take over the key; an older outcome must leave it alone.
    try { await added; }
    catch (error) { if (pending.get(key) === added) refs.delete(key); throw error; }
    finally { if (pending.get(key) === added) pending.delete(key); }
  }
}
