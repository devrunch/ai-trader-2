import { vi } from 'vitest';
import type { Bar } from '@aitrader/contracts';

export const t0 = Date.UTC(2026, 10, 9, 3, 45);
export const bar = (minute: number): Bar => ({ time: t0 + minute * 60_000, open: 100, high: 110, low: 90, close: 105, volume: 1 });

/** A surface where one pixel is one unit of price, counted down from 200. */
export function fakeSurface(bars: Bar[] = [bar(0), bar(1), bar(2)]) {
  const chart = { priceToY: (price: number) => 200 - price, yToPrice: (y: number) => 200 - y, priceArea: () => ({ height: 200, scaleWidth: 60 }), setMarkers: vi.fn() };
  const adapter = { onBars: (cb: (shown: readonly Bar[], replaying: boolean) => void) => { cb(bars, false); return () => undefined; } };
  return { chart, adapter };
}

export const priceAlert = (n: number, patch: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `alert ${String(n)}`, condition: { kind: 'price-cross', symbol: 'NSE:A', direction: 'up', level: 100 },
  frequency: 'once', expiry: '30d', note: 'support', channels: { sound: true, email: false }, state: 'active', path: 'tick', waiting: false, lastError: null,
  fireCount: 0, lastFiredAt: null, expiresAt: '2027-01-30T00:00:00.000Z', createdAt: '2026-12-30T00:00:00.000Z', overCap: false, ...patch,
});

export const fire = (n: number, at: number, patch: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, alertId: priceAlert(1).id, firedAt: new Date(at).toISOString(), title: `NSE:A crossed ${String(n)}`,
  body: null, symbol: 'NSE:A', interval: null, barTime: null, value: null, caughtUp: false, ...patch,
});
