import type { AlertCondition, AlertExpiry } from '@aitrader/contracts';

export const MAX_ACTIVE_PER_USER = 200;
const DAY_MS = 86_400_000;
export const EXPIRY_MS: Record<AlertExpiry, number> = { '1d': DAY_MS, '7d': 7 * DAY_MS, '30d': 30 * DAY_MS, '90d': 90 * DAY_MS, '1y': 365 * DAY_MS };

/** Price levels can be judged from live bar updates alone; everything else waits for the minute job. */
export const isTickCondition = (condition: AlertCondition): boolean => condition.kind === 'price-cross' || condition.kind === 'price-range';
