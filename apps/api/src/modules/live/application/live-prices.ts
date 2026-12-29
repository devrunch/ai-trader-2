import type { LiveBar, LiveData } from './ports/live-data';

export interface LivePriceUpdate { instrumentId: string; seq: number; bar: LiveBar; kind: 'forming' | 'closed' }

/** Live bars for server-side consumers; each watch holds its own lease until released. */
export class LivePrices {
  constructor(private readonly data: Pick<LiveData, 'resolve' | 'acquire' | 'watch' | 'release'>,
    private readonly warn: (message: string) => void) {}

  /** Null when the symbol is unknown or the lease is refused. `onGap` means bars may have been missed. */
  async watch(symbol: string, listener: (update: LivePriceUpdate) => void, onGap: () => void): Promise<(() => Promise<void>) | null> {
    const instrumentId = await this.data.resolve(symbol);
    if (!instrumentId) return null;
    const unwatch = this.data.watch(instrumentId, change => {
      if (change.type === 'reconnect') { onGap(); return; }
      if (change.type !== 'bar') return;
      const { seq, bar, kind } = change.update;
      listener({ instrumentId, seq, bar, kind });
    });
    try { await this.data.acquire(instrumentId); }
    catch (error) {
      unwatch();
      this.warn(`Live lease refused for ${instrumentId}: ${error instanceof Error ? error.name : 'UnknownError'}`);
      return null;
    }
    let released = false;
    return async () => {
      // The lease is reference counted: a second release would drop someone else's.
      if (released) return;
      released = true;
      unwatch();
      await this.data.release(instrumentId);
    };
  }
}
