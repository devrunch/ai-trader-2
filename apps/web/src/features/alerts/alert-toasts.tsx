import { X } from 'lucide-react';
import { useStore } from 'zustand';
import { Button } from '../../shared/ui/button';
import { dismissToast, toastStore } from './toast-store';

/** Fired alerts, newest at the bottom. The live region stays mounted so screen readers announce additions. */
export function AlertToasts() {
  const toasts = useStore(toastStore, s => s.toasts);
  return <ul aria-live="polite" className="pointer-events-none fixed bottom-3 right-3 z-[60] flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-2">
    {toasts.map(t => <li key={t.fireId} className="pointer-events-auto flex items-start gap-2 rounded-md border bg-popover px-3 py-2 text-sm shadow-lg">
      <div className="min-w-0 flex-1 break-words">
        <p className="font-semibold">{t.title}</p>
        {t.body && <p className="whitespace-pre-wrap text-muted-foreground">{t.body}</p>}
      </div>
      <Button size="icon-xs" variant="ghost" aria-label="Close" onClick={() => { dismissToast(t.fireId); }}><X /></Button>
    </li>)}
  </ul>;
}
