import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ChartSurface } from './alert-markers';

/** Half the + button's height. */
const HALF = 10;

/**
 * "Add alert at {price}" from the chart: a + beside the price scale at the pointer's height, and a right-click menu.
 * The + moves through its own style, so pointer moves render nothing.
 */
export function usePriceMenu(surface: ChartSurface, canvas: RefObject<HTMLElement | null>, format: (price: number) => string) {
  const plus = useRef<HTMLButtonElement>(null);
  const hoverPrice = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; price: string } | null>(null);

  useEffect(() => {
    const target = canvas.current;
    // The wrapper also holds the + itself, so reaching for it does not hide it.
    const host = target?.parentElement;
    if (!target || !host) return;
    const at = (event: MouseEvent) => {
      const box = target.getBoundingClientRect();
      const y = event.clientY - box.top;
      const price = y >= 0 && y <= surface.chart.priceArea().height ? surface.chart.yToPrice(y) : null;
      return price !== null && price > 0 ? { x: event.clientX - box.left, y, price: format(price) } : null;
    };
    const hide = () => { if (plus.current) plus.current.hidden = true; };
    const move = (event: PointerEvent) => {
      const button = plus.current;
      if (!button || event.target === button) return;
      const hit = at(event);
      if (!hit) { hide(); return; }
      hoverPrice.current = hit.price;
      const label = `Add alert at ${hit.price}`;
      button.hidden = false;
      button.style.top = `${String(hit.y - HALF)}px`;
      button.style.right = `${String(surface.chart.priceArea().scaleWidth)}px`;
      button.setAttribute('aria-label', label);
      button.title = label;
    };
    const context = (event: MouseEvent) => {
      const hit = at(event);
      if (!hit) return;
      event.preventDefault();
      setMenu(hit);
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', hide);
    target.addEventListener('contextmenu', context);
    return () => { host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', hide); target.removeEventListener('contextmenu', context); };
  }, [surface, canvas, format]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key !== 'Escape' : event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [menu]);

  /** The price on the + button's label, so a scale that moved since cannot make the click differ. */
  const hovered = (): string | null => hoverPrice.current;
  return { plus, menu, close: () => { setMenu(null); }, hovered };
}
