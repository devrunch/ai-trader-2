import { useEffect, useRef } from 'react';
import type { useAlertLines } from './alert-lines';
import type { ChartSurface } from './alert-markers';

/**
 * A dashed line per alert level, with a handle on the price scale to drag it. They follow the scale every animation frame
 * through their own style, never through React state, and are clipped to the price pane.
 */
export function AlertHandles({ surface, lines, start, format }: {
  surface: ChartSurface; lines: ReturnType<typeof useAlertLines>['lines']; start: ReturnType<typeof useAlertLines>['start']; format: (price: number) => string }) {
  const area = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    let frame = 0;
    const place = () => {
      const { height, scaleWidth } = surface.chart.priceArea();
      if (area.current) area.current.style.height = `${String(height)}px`;
      for (const line of lines) {
        const row = rows.current.get(line.id);
        if (!row) continue;
        const y = surface.chart.priceToY(line.level);
        row.style.visibility = y === null ? 'hidden' : 'visible';
        row.style.transform = `translateY(${String(y ?? 0)}px)`;
        if (row.lastElementChild instanceof HTMLElement) row.lastElementChild.style.width = `${String(scaleWidth)}px`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => { cancelAnimationFrame(frame); };
  }, [surface, lines]);
  return <div ref={area} className="pointer-events-none absolute inset-x-0 top-0 z-[4] overflow-hidden">
    {lines.map(line => <div key={line.id} className="absolute inset-x-0 top-0" style={{ visibility: 'hidden' }}
      ref={el => { if (el) rows.current.set(line.id, el); else rows.current.delete(line.id); }}>
      <div className="border-t border-dashed border-accent" />
      <span role="slider" tabIndex={0} aria-label="Alert price" aria-valuenow={line.level}
        className="num pointer-events-auto absolute right-0 top-0 -translate-y-1/2 cursor-ns-resize touch-none bg-accent px-1 text-xs text-accent-foreground"
        onPointerDown={event => { start(line.id, line.level, event); }}>{format(line.level)}</span>
    </div>)}
  </div>;
}
