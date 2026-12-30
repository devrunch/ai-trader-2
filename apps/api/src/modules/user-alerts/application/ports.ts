import type { AlertPush, UserAlertFire } from '@aitrader/contracts';
import type { Alert } from '../domain/alert';

export interface AlertStore {
  insert(alert: Alert): Promise<void>;
  /**
   * Writes only what a user change owns: condition, frequency, expiry, note, channels, state, expiresAt, lastCheckedAt and updatedAt.
   * A re-arm also writes `eval` and resets waiting and lastError. Fire history is never written.
   */
  saveUser(alert: Alert, rearm: boolean): Promise<void>;
  /**
   * Writes only what a check owns: eval, waiting, lastError, fireCount, lastFiredAt, lastCheckedAt, and state when it becomes fired or expired.
   * Writes nothing and returns false unless the stored updatedAt is `expectedUpdatedAt`, so a check cannot undo a later user change.
   * Also false when the alert has been deleted.
   */
  saveEvaluation(alert: Alert, expectedUpdatedAt: number): Promise<boolean>;
  /** Reads never return soft-deleted alerts. */
  get(userId: string, id: string): Promise<Alert | null>;
  /** Newest first. */
  list(userId: string): Promise<Alert[]>;
  /** Every user's active alerts. */
  active(): Promise<Alert[]>;
  countActive(userId: string): Promise<number>;
  /** Returns how many were deleted; their fires stay. */
  softDelete(userId: string, ids: string[]): Promise<number>;
}

/** `firedAt` is epoch milliseconds. */
export type NewFire = Omit<UserAlertFire, 'firedAt'> & { userId: string; fireKey: string; firedAt: number };

export interface FireStore {
  /** False when (alertId, fireKey) already exists. */
  insert(fire: NewFire): Promise<boolean>;
  /** Newest first. */
  list(userId: string, opts: { alertId?: string; symbol?: string; limit: number }): Promise<UserAlertFire[]>;
  unseen(userId: string): Promise<number>;
  markSeen(userId: string): Promise<void>;
}

export interface AlertChange { userId: string; alertId: string }

export interface AlertChanges {
  publish(change: AlertChange): Promise<void>;
}

export interface AlertPushPort {
  push(userId: string, payload: AlertPush): Promise<void>;
}

export interface PriceReader {
  /** The newest price of the symbol; null when it has none. */
  last(symbol: string): Promise<number | null>;
}

export interface TickPaths {
  /**
   * The minute job replayed the alert from its stored cursor, in a run that started at `readAt`. Until then an alert loaded at start,
   * or hit by a feed gap, is not judged live.
   */
  replayDone(userId: string, alertId: string, readAt: number): Promise<void>;
  pathOf(alertId: string): 'tick' | 'minute';
  /** When the last live update for the alert was processed, by the wall clock: whether the live path is still fed. In memory only. */
  lastUpdateAt(alertId: string): number | null;
  /** How far in market time the live path judged the alert: just inside the last judged bar. In memory only. */
  judgedThrough(alertId: string): number | null;
  /** True when the per-user symbol cap alone keeps the alert off the live path. */
  overCap(alertId: string): boolean;
}

export interface LiveBarUpdate {
  seq: number;
  kind: 'forming' | 'closed';
  bar: { time: number; high: number; low: number; close: number };
}

export interface LivePriceFeed {
  /**
   * Null when the symbol is unknown or the lease is refused, which may pass; rejects when the symbol lookup fails.
   * `onGap` means updates may have been missed. Resolves to the lease's release.
   */
  watch(symbol: string, listener: (update: LiveBarUpdate) => void, onGap: () => void): Promise<(() => Promise<void>) | null>;
}

export interface FireSink {
  /** False when this fire key was already delivered; throws only when nothing was recorded. */
  fire(alert: Alert, fire: { key: string; value: number | null; barTime: number | null; text: string }, opts: { caughtUp: boolean }): Promise<boolean>;
}
