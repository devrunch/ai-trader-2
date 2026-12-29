import type { AlertCondition, AlertExpiry, AlertFrequency, AlertState } from '@aitrader/contracts';

/** What the evaluator carries from one check to the next; stored as jsonb. */
export interface EvalMemory {
  /** `at` is on the level or bound itself. */
  side?: 'above' | 'below' | 'at' | 'inside' | 'outside';
  /** Last five bars that fired, for the per-bar frequencies. */
  firedBars?: number[];
  /** Last 50 divergences already considered, as `<kind>:<confirmedAt>`; absent until the first look. */
  divergences?: string[];
  /** Newest 200 news or event ids already considered. */
  seen?: string[];
  lastValue?: number;
}

/** Times are epoch milliseconds. */
export interface Alert {
  id: string;
  userId: string;
  condition: AlertCondition;
  frequency: AlertFrequency;
  expiry: AlertExpiry;
  note: string | null;
  channels: { sound: boolean; email: boolean };
  state: AlertState;
  eval: EvalMemory;
  waiting: boolean;
  lastError: string | null;
  fireCount: number;
  lastFiredAt: number | null;
  lastCheckedAt: number | null;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}
