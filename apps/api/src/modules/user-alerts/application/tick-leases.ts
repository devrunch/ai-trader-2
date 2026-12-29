import { messageOf } from '../../../shared/errors';
import type { LiveBarUpdate, LivePriceFeed } from './ports';
import type { SeenBar } from './tick-bar';

export interface Lease {
  release: (() => Promise<void>) | null;
  last: SeenBar | null;
  /** When the last update was processed. */
  at: number | null;
  tail: Promise<void>;
}

export interface LeaseHooks {
  /** Settles when the changes requested so far have landed. */
  gate: () => Promise<void>;
  update: (symbol: string, lease: Lease, update: LiveBarUpdate) => Promise<void>;
  /** Updates for the symbol may have been missed. */
  gap: (symbol: string) => void;
  warn: (message: string) => void;
}

/** One watch per symbol; each symbol's updates run one at a time. */
export class TickLeases {
  private readonly leases = new Map<string, Lease>();
  constructor(private readonly feed: LivePriceFeed, private readonly hooks: LeaseHooks) {}

  has(symbol: string): boolean { return Boolean(this.leases.get(symbol)?.release); }

  lastAt(symbol: string): number | null { return this.leases.get(symbol)?.at ?? null; }

  /** Settles when every update received so far is processed. */
  async idle(): Promise<void> {
    await Promise.all([...this.leases.values()].map(l => l.tail));
  }

  /** Releases what is not wanted and takes what is missing; a refused symbol is tried again on the next call. */
  async sync(wanted: ReadonlySet<string>): Promise<void> {
    const unwanted = [...this.leases.keys()].filter(s => !wanted.has(s));
    await Promise.all(unwanted.map(s => this.drop(s)));
    await Promise.all([...wanted].filter(s => !this.leases.has(s)).map(s => this.take(s)));
  }

  private async take(symbol: string): Promise<void> {
    const lease: Lease = { release: null, last: null, at: null, tail: Promise.resolve() };
    this.leases.set(symbol, lease);
    try {
      lease.release = await this.feed.watch(symbol, update => { this.enqueue(symbol, lease, update); }, () => {
        // The bar before the gap is no measure of what traded since.
        lease.last = null;
        this.hooks.gap(symbol);
      });
    } catch (error) {
      this.hooks.warn(`alerts: ${symbol} could not be watched: ${messageOf(error)}`);
    }
    if (!lease.release) this.leases.delete(symbol);
  }

  private async drop(symbol: string): Promise<void> {
    const lease = this.leases.get(symbol);
    this.leases.delete(symbol);
    try {
      await lease?.release?.();
    } catch (error) {
      this.hooks.warn(`alerts: ${symbol} lease not released: ${messageOf(error)}`);
    }
  }

  private enqueue(symbol: string, lease: Lease, update: LiveBarUpdate): void {
    lease.tail = Promise.all([lease.tail, this.hooks.gate()])
      .then(() => this.leases.get(symbol) === lease ? this.hooks.update(symbol, lease, update) : undefined)
      .catch((error: unknown) => { this.hooks.warn(`alerts: update for ${symbol} failed: ${messageOf(error)}`); });
  }
}
