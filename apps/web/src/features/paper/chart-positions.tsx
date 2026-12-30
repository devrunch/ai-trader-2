import { useEffect, useMemo, useRef, useState } from 'react';
import type { PaperPosition } from '@aitrader/contracts';
import { ApiError } from '../../shared/api/api-error';
import { Button } from '../../shared/ui/button';
import type { ChartScale } from '../chart';
import { chartLines, type ChartLine } from './chart-lines';
import { formatMoney } from './paper-format';
import { CloseButton, ProtectDialog } from './position-actions';
import { useCancelPaperOrder, useOpenPaperOrders, usePaperPositions } from './use-paper';
import { useInstrumentInfo } from '../../shared/api/use-instrument';
import { useProtectPosition } from './use-position-actions';
import { useLineDrag } from '../../shared/ui/use-line-drag';

const BORDER: Record<ChartLine['tone'], string> = { up: 'border-up', down: 'border-down', accent: 'border-accent' };
const TEXT: Record<ChartLine['tone'], string> = { up: 'text-up', down: 'text-down', accent: 'text-accent' };

/**
 * Paper positions, their stop-loss and target, and working orders drawn on the chart. A position line has Close and Stop / target;
 * a stop-loss or target line can be dragged to a new level (saved on release) or removed. Lines move with the price scale every
 * animation frame through their own style, never through React state.
 */
export function ChartPositions({ symbol, scale }: { symbol: string; scale: ChartScale }) {
  const info = useInstrumentInfo(symbol);
  const positions = usePaperPositions();
  const orders = useOpenPaperOrders();
  const cancel = useCancelPaperOrder();
  const protect = useProtectPosition();
  const [editing, setEditing] = useState<PaperPosition | null>(null);
  const instrument = info.data?.instrument;
  const tick = instrument ? instrument.minmov / instrument.pricescale : 0.01;
  const lines = useMemo(() => chartLines(positions.data?.positions ?? [], orders.data?.orders ?? [], new Set([symbol, ...(instrument ? [instrument.id] : [])])),
    [positions.data, orders.data, symbol, instrument]);
  const { drag, start } = useLineDrag(scale, tick, (key, price) => {
    const line = lines.find(l => l.key === key);
    if (!line || line.kind === 'position' || line.kind === 'order') return;
    protect.mutate({ instrumentId: line.order.instrumentId, product: line.order.product, ...(line.kind === 'stop' ? { stopLoss: price } : { target: price }) });
  });
  const rows = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    let frame = 0;
    const place = () => {
      for (const line of lines) {
        const row = rows.current.get(line.key);
        if (!row) continue;
        const y = scale.priceToY(drag?.key === line.key ? drag.price : line.price);
        row.style.visibility = y === null ? 'hidden' : 'visible';
        row.style.transform = `translateY(${String(y ?? 0)}px)`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => { cancelAnimationFrame(frame); };
  }, [lines, scale, drag]);
  if (lines.length === 0) return null;
  return <div className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-label="Paper trades on the chart">
    {lines.map(line => <div key={line.key} data-testid={line.key} className="absolute left-0 right-16 top-0" style={{ visibility: 'hidden' }}
      ref={el => { if (el) rows.current.set(line.key, el); else rows.current.delete(line.key); }}>
      <div className={`border-t ${line.kind === 'position' ? '' : 'border-dashed'} ${BORDER[line.tone]}`} />
      <div className="pointer-events-auto absolute right-2 flex -translate-y-1/2 items-center gap-1 rounded border bg-panel px-1.5 py-0.5 text-xs shadow-sm">
        {line.kind === 'stop' || line.kind === 'target'
          ? <span role="slider" aria-label={`Drag to move the ${line.kind === 'stop' ? 'stop loss' : 'target'}`} aria-valuenow={drag?.key === line.key ? drag.price : line.price}
            tabIndex={0} className={`num cursor-ns-resize font-medium ${TEXT[line.tone]}`} onPointerDown={event => { start(line.key, line.price, event); }}>
            {drag?.key === line.key ? `${line.kind === 'stop' ? 'Stop' : 'Target'} ${formatMoney(drag.price, line.order.currency)}` : line.label}
          </span>
          : <span className={`num font-medium ${TEXT[line.tone]}`}>{line.label}</span>}
        {line.kind === 'position' && <>
          <Button size="xs" variant="outline" onClick={() => { setEditing(line.position); }}>Stop / target</Button>
          <CloseButton position={line.position} />
        </>}
        {line.kind !== 'position'
          && <Button size="xs" variant="ghost" aria-label={`Cancel ${line.label}`} disabled={cancel.isPending} onClick={() => { cancel.mutate(line.order.id); }}>✕</Button>}
      </div>
    </div>)}
    {protect.isError && <p role="alert" className="pointer-events-auto absolute right-20 top-10 rounded border bg-panel px-2 py-1 text-xs text-down">
      {protect.error instanceof ApiError ? protect.error.message : 'Not saved'}</p>}
    {editing && <ProtectDialog position={editing} orders={orders.data?.orders ?? []} onClose={() => { setEditing(null); }} />}
  </div>;
}
