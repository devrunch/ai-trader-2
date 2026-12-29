import type { QueryClient } from '@tanstack/react-query';
import type { AlertPush } from '@aitrader/contracts';
import type { liveClient } from '../../shared/live';
import { playAlertSound } from './alert-sound';
import { addToast, clearToasts } from './toast-store';
import { ALERTS_KEY } from './use-alerts';

function notifyHidden({ title, body, fireId }: AlertPush): void {
  if (!document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  // The tag collapses the copies raised by several open tabs.
  new Notification(title, { tag: fireId, ...(body === null ? {} : { body }) });
}

/** Sound and browser notification are extras: some browsers refuse them, and the toast already shows the alert. */
function attempt(extra: () => void): void {
  try {
    extra();
  } catch {
    // Nothing to tell the user that the toast does not.
  }
}

/** Shows each pushed alert and refreshes what it changed. Returns the stop function. */
export function startAlertPush(client: Pick<ReturnType<typeof liveClient>, 'onPush'>, queries: QueryClient): () => void {
  const off = client.onPush('alert', push => {
    void queries.invalidateQueries({ queryKey: ALERTS_KEY });
    void queries.invalidateQueries({ queryKey: ['notifications'] });
    if (!push) return;
    addToast(push);
    if (push.sound) attempt(playAlertSound);
    attempt(() => { notifyHidden(push); });
  });
  return () => { off(); clearToasts(); };
}
