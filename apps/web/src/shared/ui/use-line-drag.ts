import { useState, type PointerEvent as ReactPointerEvent } from 'react';
/** A price pane's scale: pixels to prices and back. */
interface PriceScale { priceToY: (price: number) => number | null; yToPrice: (y: number) => number | null }

/** Rounds a price to the instrument's tick (0.05 for NSE shares, 0.01 for gold) and drops float noise. */
export function toTick(price: number, tick: number): number {
  if (!(tick > 0)) return Math.round(price * 100) / 100;
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick)));
  return Number((Math.round(price / tick) * tick).toFixed(decimals));
}

/** A press that moves less than this is a click or a jitter, not a drag. */
const THRESHOLD_PX = 4;

/**
 * Dragging a level line on the chart: the line follows the pointer (in chart prices) and the new level is saved
 * once, on release. Nothing is saved for a press that stays within a few pixels.
 */
export function useLineDrag(scale: PriceScale, tick: number, onDrop: (key: string, price: number) => void) {
  const [drag, setDrag] = useState<{ key: string; price: number } | null>(null);
  const start = (key: string, price: number, event: ReactPointerEvent) => {
    const fromY = scale.priceToY(price);
    if (fromY === null) return;
    event.preventDefault();
    const startY = event.clientY;
    let latest = price;
    let dragging = false;
    const move = (e: PointerEvent) => {
      dragging ||= Math.abs(e.clientY - startY) >= THRESHOLD_PX;
      if (!dragging) return;
      const next = scale.yToPrice(fromY + e.clientY - startY);
      if (next === null) return;
      latest = Math.abs(e.clientY - startY) < THRESHOLD_PX ? price : toTick(next, tick);
      setDrag({ key, price: latest });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      setDrag(null);
    };
    const up = () => { end(); if (latest !== price) onDrop(key, latest); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
  };
  return { drag, start };
}
