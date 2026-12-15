import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ChartScale } from '../chart';

/** Rounds a price to the instrument's tick (0.05 for NSE shares, 0.01 for gold) and drops float noise. */
export function toTick(price: number, tick: number): number {
  if (!(tick > 0)) return Math.round(price * 100) / 100;
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick)));
  return Number((Math.round(price / tick) * tick).toFixed(decimals));
}

/**
 * Dragging a stop-loss or target line on the chart: the line follows the pointer (in chart prices) and the new level is saved
 * once, on release. Nothing is saved for a click that does not move the line.
 */
export function useLineDrag(scale: ChartScale, tick: number, onDrop: (key: string, price: number) => void) {
  const [drag, setDrag] = useState<{ key: string; price: number } | null>(null);
  const start = (key: string, price: number, event: ReactPointerEvent) => {
    const fromY = scale.priceToY(price);
    if (fromY === null) return;
    event.preventDefault();
    const startY = event.clientY;
    let latest = price;
    const move = (e: PointerEvent) => {
      const next = scale.yToPrice(fromY + e.clientY - startY);
      if (next === null) return;
      latest = toTick(next, tick);
      setDrag({ key, price: latest });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      if (latest !== price) onDrop(key, latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return { drag, start };
}
