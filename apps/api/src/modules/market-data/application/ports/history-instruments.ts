interface HistoryMapping {
  providerSymbol: string;
  providerToken?: string;
  volumeType: 'real' | 'tick' | 'none';
}
export interface HistoryInstruments {
  getMapping(id: string, provider: 'kite' | 'deriv' | 'us-delayed', signal: AbortSignal): Promise<HistoryMapping | undefined>;
  held(signal: AbortSignal): Promise<string[]>;
  /** The dated futures behind a continuous id (`ROOT1!`), expired ones included while still on record. */
  continuousChain(id: string, signal: AbortSignal): Promise<Array<{ id: string; expiry: string }>>;
}
