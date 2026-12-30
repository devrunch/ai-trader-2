import { useState } from 'react';
import type { AlertCondition, UserAlert, UserAlertCreate } from '@aitrader/contracts';
import { useLineDrag } from '../../shared/ui/use-line-drag';
import { useUpdateAlert } from '../alerts';
import type { ChartScale } from './chart-adapter';

type PriceCrossAlert = UserAlert & { condition: Extract<AlertCondition, { kind: 'price-cross' }> };

const isPriceCross = (alert: UserAlert): alert is PriceCrossAlert => alert.condition.kind === 'price-cross';

/** The whole alert again with a new level: an update is a full replace. */
function atLevel({ condition, frequency, expiry, note, channels }: PriceCrossAlert, level: number): UserAlertCreate {
  return { condition: { ...condition, level }, frequency, expiry, note: note ?? undefined, channels };
}

/**
 * The symbol's active price alerts as draggable levels. A dropped level is saved at once and held while the save and the
 * re-read are in flight; a failed save drops the held level, so the line returns.
 */
export function useAlertLines(alerts: readonly UserAlert[], symbol: string, scale: ChartScale, tick: number) {
  const update = useUpdateAlert();
  const [held, setHeld] = useState<Record<string, number>>({});
  const active = alerts.filter(isPriceCross).filter(a => a.state === 'active' && a.condition.symbol === symbol);
  const lines = active.map(a => ({ id: a.id, level: held[a.id] ?? a.condition.level }));
  const { drag, start } = useLineDrag(scale, tick, (id, level) => {
    const alert = active.find(a => a.id === id);
    if (!alert) return;
    setHeld(current => ({ ...current, [id]: level }));
    // The mutation keeps the error for the chart to show.
    void update.mutateAsync({ id, body: atLevel(alert, level) }).catch(() => undefined).finally(() => {
      setHeld(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => key !== id || value !== level)));
    });
  });
  return { lines: lines.map(line => (drag?.key === line.id ? { ...line, level: drag.price } : line)), start, error: update.error };
}
