/** Why a database call failed, in words an operator can act on: a slow query, a pool with no free connection, or no database. */
export function storageFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if ((error instanceof Error && error.name === 'TimeoutError') || message.includes('statement timeout')) return 'query took over 5 s';
  if (message.includes('timeout exceeded when trying to connect')) return 'no free database connection within 3 s';
  if (code === 'ECONNREFUSED' || message.includes('Connection terminated') || message.includes('ECONNREFUSED')) return 'database not reachable';
  return error instanceof Error ? error.name : 'unknown';
}

const WARN_EVERY_MS = 60_000;

/** Warns when requests wait for a pooled connection: the pool is the bottleneck, not one slow query. */
export class PoolWatch {
  private lastWarned = Number.NEGATIVE_INFINITY;
  constructor(private readonly pool: { totalCount: number; idleCount: number; waitingCount: number }, private readonly max: number,
    private readonly warn: (entry: Record<string, unknown>) => void, private readonly now: () => number) {}

  check(): void {
    if (this.pool.waitingCount === 0 || this.now() - this.lastWarned < WARN_EVERY_MS) return;
    this.lastWarned = this.now();
    this.warn({ message: 'database connections exhausted', max: this.max, total: this.pool.totalCount, idle: this.pool.idleCount, waiting: this.pool.waitingCount });
  }
}
