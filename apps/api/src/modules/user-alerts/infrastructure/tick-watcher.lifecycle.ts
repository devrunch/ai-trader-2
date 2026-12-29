import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { messageOf } from '../../../shared/errors';
import type { AlertChange, TickWatcher, UserAlerts } from '../application/index';
import type { RedisAlertChanges } from './redis-alert-changes';

/** Runs the tick watcher with the process. A failure here leaves the alerts to the minute job, so it is only logged. */
export class TickWatcherLifecycle implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('UserAlerts');

  constructor(private readonly watcher: Pick<TickWatcher, 'start' | 'reload' | 'changed' | 'stop'>,
    private readonly changes: Pick<RedisAlertChanges, 'subscribe'>, private readonly alerts: Pick<UserAlerts, 'onChange'>) {}

  onModuleInit(): void {
    const changed = (change: AlertChange): Promise<void> => this.attempt('change not applied', this.watcher.changed(change));
    // Local changes arrive even with Redis down; a second delivery only re-reads the alert.
    // Returned, so a delete or pause answers only once the updates in flight are done.
    this.alerts.onChange(changed);
    this.changes.subscribe(change => { void changed(change); });
    // Not awaited: boot does not wait for the leases.
    void this.attempt('live watch not started', this.watcher.start());
  }

  reload(): Promise<void> {
    return this.attempt('live watch not reloaded', this.watcher.reload());
  }

  onModuleDestroy(): Promise<void> {
    return this.watcher.stop();
  }

  private async attempt(what: string, work: Promise<void>): Promise<void> {
    try {
      await work;
    } catch (error) {
      this.logger.warn(`alerts: ${what}: ${messageOf(error)}`);
    }
  }
}
