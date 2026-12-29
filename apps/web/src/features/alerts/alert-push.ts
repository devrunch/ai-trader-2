import type { QueryClient } from '@tanstack/react-query';
import type { AlertPush } from '@aitrader/contracts';
import type { liveClient } from '../../shared/live';
import { playAlertSound } from './alert-sound';
import { addToast, clearToasts } from './toast-store';
import { ALERTS_KEY } from './use-alerts';

function notifyHidden({ title, body }: AlertPush): void {
  if (!document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    new Notification(title, body === null ? {} : { body });
  } catch (error) {
    // Some mobile browsers allow notifications only from a service worker; the toast still shows the alert.
    if (!(error instanceof TypeError)) throw error;
  }
}

/** Shows each pushed alert and refreshes what it changed. Returns the stop function. */
export function startAlertPush(client: Pick<ReturnType<typeof liveClient>, 'onPush'>, queries: QueryClient): () => void {
  const off = client.onPush('alert', push => {
    addToast(push);
    if (push.sound) playAlertSound();
    notifyHidden(push);
    void queries.invalidateQueries({ queryKey: ALERTS_KEY });
    void queries.invalidateQueries({ queryKey: ['notifications'] });
  });
  return () => { off(); clearToasts(); };
}
