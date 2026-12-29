import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveClient, type SocketLike } from '../../shared/live/live-client';
import { startAlertPush } from './alert-push';
import { AlertToasts } from './alert-toasts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const push = (n: number, patch: Record<string, unknown> = {}) => ({ notificationId: null, alertId: id(1), fireId: id(n), title: `Alert ${String(n)}`,
  body: `Text ${String(n)}`, symbol: 'NSE:INFY', interval: null, sound: false, ...patch });

const tones: Array<{ frequency: number; seconds: number }> = [];
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume(): Promise<void> { return Promise.resolve(); }
  createOscillator() {
    const tone = { frequency: 0, seconds: 0 };
    return { frequency: { set value(v: number) { tone.frequency = v; } }, connect: vi.fn(), start: () => { tones.push(tone); }, stop: (at: number) => { tone.seconds = at; } };
  }
}
const shown: Array<{ title: string; options: NotificationOptions | undefined }> = [];
const FakeNotification = Object.assign(
  function (title: string, options?: NotificationOptions) { shown.push({ title, options }); },
  { permission: 'granted' },
);

let hidden = false;
let stop: () => void;
let live: LiveClient;
let receive: (payload: unknown) => void;
const queries = new QueryClient();
const invalidate = vi.spyOn(queries, 'invalidateQueries');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('Notification', FakeNotification);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const handlers = new Map<string, (payload: unknown) => void>();
  const socket: SocketLike = { connected: false, on: (event, fn) => { handlers.set(event, fn); }, emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
  live = new LiveClient({ socket, store: { set: vi.fn() } });
  live.start();
  stop = startAlertPush(live, queries);
  receive = payload => { act(() => { handlers.get('alert')?.(payload); }); };
  render(<AlertToasts />);
});
afterEach(() => {
  cleanup(); stop(); live.stop();
  vi.useRealTimers(); vi.unstubAllGlobals(); invalidate.mockClear();
  tones.length = 0; shown.length = 0; hidden = false; FakeNotification.permission = 'granted';
});

describe('live alert delivery', () => {
  it('shows a toast and refreshes the lists when an alert arrives', () => {
    receive(push(2));
    expect(screen.getByText('Alert 2')).toBeDefined();
    expect(screen.getByText('Text 2')).toBeDefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['alerts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['notifications'] });
  });

  it('plays the sound only when asked', () => {
    receive(push(2));
    expect(tones).toEqual([]);
    receive(push(3, { sound: true }));
    expect(tones).toEqual([{ frequency: 880, seconds: 0.15 }]);
  });

  it('shows a browser notification only when the tab is hidden and allowed', () => {
    receive(push(2));
    hidden = true;
    FakeNotification.permission = 'default';
    receive(push(3));
    expect(shown).toEqual([]);
    FakeNotification.permission = 'granted';
    receive(push(4));
    expect(shown).toEqual([{ title: 'Alert 4', options: { body: 'Text 4', tag: id(4) } }]);
  });

  it('still shows the toast when the browser has no notifications or audio', () => {
    vi.stubGlobal('Notification', undefined);
    vi.stubGlobal('AudioContext', undefined);
    hidden = true;
    receive(push(2, { sound: true }));
    expect(screen.getByText('Alert 2')).toBeDefined();
  });

  it('shows nothing for a malformed push but still refreshes the lists', () => {
    receive({ title: 'Broken' });
    expect(screen.queryByText('Broken')).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['alerts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['notifications'] });
  });

  it('refreshes the lists even when the sound fails', () => {
    const broken = vi.spyOn(FakeAudioContext.prototype, 'createOscillator').mockImplementation(() => { throw new Error('no audio device'); });
    hidden = true;
    receive(push(2, { sound: true }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['alerts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['notifications'] });
    expect(screen.getByText('Alert 2')).toBeDefined();
    expect(shown).toHaveLength(1);
    broken.mockRestore();
  });

  it('keeps at most four toasts, dropping the oldest', () => {
    for (const n of [2, 3, 4, 5, 6]) receive(push(n));
    expect(screen.queryByText('Alert 2')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(4);
  });

  it('dismisses a toast after 8 seconds or when closed', () => {
    receive(push(2));
    act(() => { vi.advanceTimersByTime(1_000); });
    receive(push(3));
    act(() => { vi.advanceTimersByTime(7_000); });
    expect(screen.queryByText('Alert 2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Alert 3')).toBeNull();
  });
});
