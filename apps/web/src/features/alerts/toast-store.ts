import { createStore } from 'zustand';
import type { AlertPush } from '@aitrader/contracts';

const MAX_TOASTS = 4;
const TOAST_MS = 8_000;

export const toastStore = createStore<{ toasts: AlertPush[] }>(() => ({ toasts: [] }));
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function dismissToast(fireId: string): void {
  clearTimeout(timers.get(fireId));
  timers.delete(fireId);
  toastStore.setState(state => ({ toasts: state.toasts.filter(t => t.fireId !== fireId) }));
}

export function addToast(push: AlertPush): void {
  dismissToast(push.fireId);
  toastStore.setState(state => ({ toasts: [...state.toasts, push] }));
  timers.set(push.fireId, setTimeout(() => { dismissToast(push.fireId); }, TOAST_MS));
  for (const old of toastStore.getState().toasts.slice(0, -MAX_TOASTS)) dismissToast(old.fireId);
}

export function clearToasts(): void {
  for (const { fireId } of toastStore.getState().toasts) dismissToast(fireId);
}
