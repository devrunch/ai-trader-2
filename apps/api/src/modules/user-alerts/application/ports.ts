import type { AlertPush, UserAlertFire } from '@aitrader/contracts';
import type { Alert } from '../domain/alert';

export interface AlertStore {
  insert(alert: Alert): Promise<void>;
  /**
   * Writes only what a user change owns: condition, frequency, expiry, note, channels, state, expiresAt, lastCheckedAt and updatedAt.
   * An empty `eval` is a re-arm: it also resets eval, waiting and lastError. Fire history is never written.
   */
  saveUser(alert: Alert): Promise<void>;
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
  list(userId: string, opts: { alertId?: string; limit: number }): Promise<UserAlertFire[]>;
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

export interface TickPaths {
  pathOf(alertId: string): 'tick' | 'minute';
  /** When the last live update for the alert was processed; in memory only. */
  lastUpdateAt(alertId: string): number | null;
}

export interface FireSink {
  /** False when this fire key was already delivered; throws only when nothing was recorded. */
  fire(alert: Alert, fire: { key: string; value: number | null; barTime: number | null; text: string }, opts: { caughtUp: boolean }): Promise<boolean>;
}
