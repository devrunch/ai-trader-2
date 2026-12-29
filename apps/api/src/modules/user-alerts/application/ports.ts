import type { UserAlertFire } from '@aitrader/contracts';
import type { Alert } from '../domain/alert';

export interface AlertStore {
  insert(alert: Alert): Promise<void>;
  save(alert: Alert): Promise<void>;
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

export interface TickPaths {
  pathOf(alertId: string): 'tick' | 'minute';
  /** When the last live update for the alert was processed; in memory only. */
  lastUpdateAt(alertId: string): number | null;
}

export interface FireSink {
  /** False when this fire key was already delivered. */
  fire(alert: Alert, fire: { key: string; value: number | null; barTime: number | null; text: string }, opts: { caughtUp: boolean }): Promise<boolean>;
}
