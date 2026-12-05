import { useEffect, useMemo, useRef } from 'react';
import { Button } from '../../shared/ui/button';
import { chartLines, type ChartLine } from './chart-lines';
import { CloseButton } from './position-actions';
import { useCancelPaperOrder, useOpenPaperOrders, usePaperPositions } from './use-paper';
import { useInstrumentInfo } from './use-position-actions';

const BORDER: Record<ChartLine['tone'], string> = { up: 'border-up', down: 'border-down', accent: 'border-accent' };
const TEXT: Record<ChartLine['tone'], string> = { up: 'text-up', down: 'text-down', accent: 'text-accent' };

/**
 * Paper positions, their stop-loss and target, and working orders drawn on the chart, with Close and cancel right on the line.
 * Lines move with the price scale every animation frame through their own style, never through React state.
 */
export function ChartPositions({ symbol, priceToY }: { symbol: string; priceToY: (price: number) => number | null }) {
  const info = useInstrumentInfo(symbol);
  const positions = usePaperPositions();
  const orders = useOpenPaperOrders();
  const cancel = useCancelPaperOrder();
  const contract = info.data?.instrument.id;
  const lines = useMemo(() => chartLines(positions.data?.positions ?? [], orders.data?.orders ?? [], new Set([symbol, ...(contract ? [contract] : [])])),
    [positions.data, orders.data, symbol, contract]);
  const rows = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    let frame = 0;
    const place = () => {
      for (const line of lines) {
        const row = rows.current.get(line.key);
        if (!row) continue;
        const y = priceToY(line.price);
        row.style.visibility = y === null ? 'hidden' : 'visible';
        row.style.transform = `translateY(${String(y ?? 0)}px)`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => { cancelAnimationFrame(frame); };
  }, [lines, priceToY]);
  if (lines.length === 0) return null;
  return <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-label="Paper trades on the chart">
    {lines.map(line => <div key={line.key} data-testid={line.key} className="absolute left-0 right-16 top-0" style={{ visibility: 'hidden' }}
      ref={el => { if (el) rows.current.set(line.key, el); else rows.current.delete(line.key); }}>
      <div className={`border-t ${line.kind === 'position' ? '' : 'border-dashed'} ${BORDER[line.tone]}`} />
      <div className="pointer-events-auto absolute right-2 flex -translate-y-1/2 items-center gap-1 rounded border bg-panel px-1.5 py-0.5 text-xs shadow-sm">
        <span className={`num font-medium ${TEXT[line.tone]}`}>{line.label}</span>
        {line.kind === 'position'
          ? <CloseButton position={line.position} />
          : <Button size="xs" variant="ghost" aria-label={`Cancel ${line.label}`} disabled={cancel.isPending} onClick={() => { cancel.mutate(line.order.id); }}>✕</Button>}
      </div>
    </div>)}
  </div>;
}
