import { useRef, useState } from 'react';
import type { AlertCondition, UserAlert, UserAlertCreate } from '@aitrader/contracts';
import { useLineDrag } from '../../shared/ui/use-line-drag';
import { useLatestAlert, useUpdateAlert } from '../alerts';
import type { ChartScale } from './chart-adapter';

type PriceCrossAlert = UserAlert & { condition: Extract<AlertCondition, { kind: 'price-cross' }> };

const isPriceCross = (alert: UserAlert): alert is PriceCrossAlert => alert.condition.kind === 'price-cross';
/** Only an active level may be saved: saving a fired or paused one would arm it again. */
const isLive = (alert: UserAlert | undefined): alert is PriceCrossAlert => alert !== undefined && alert.state === 'active' && isPriceCross(alert);

/** A press on an alert line that moves less than this is a click, not a drag. */
const THRESHOLD_PX = 4;

/** The whole alert again with a new level: an update is a full replace. */
function atLevel({ condition, frequency, expiry, note, channels }: PriceCrossAlert, level: number): UserAlertCreate {
  return { condition: { ...condition, level }, frequency, expiry, note: note ?? undefined, channels };
}

/**
 * The symbol's active price alerts as draggable levels. A dropped level is saved at once and held while the save and the
 * re-read are in flight; a failed save drops the held level, so the line returns. Saves of one alert go one after another,
 * so the last drop wins.
 */
export function useAlertLines(alerts: readonly UserAlert[], symbol: string, scale: ChartScale, tick: number) {
  const update = useUpdateAlert();
  const [held, setHeld] = useState<Record<string, number>>({});
  const active = alerts.filter(isLive).filter(a => a.condition.symbol === symbol);
  const lines = active.map(a => ({ id: a.id, title: a.title, level: held[a.id] ?? a.condition.level }));
  const latestAlert = useLatestAlert();
  const saves = useRef(new Map<string, Promise<void>>());
  const { drag, start } = useLineDrag(scale, tick, (id, level) => {
    // Fired, paused or deleted during the drag.
    if (!isLive(latestAlert(id))) return;
    setHeld(current => ({ ...current, [id]: level }));
    const save = (saves.current.get(id) ?? Promise.resolve())
      .then(async () => {
        // Read again: it may have fired while the save before this one ran.
        const alert = latestAlert(id);
        if (isLive(alert)) await update.mutateAsync({ id, body: atLevel(alert, level) });
      })
      // The mutation keeps the error for the chart to show.
      .catch(() => undefined)
      .finally(() => {
        if (saves.current.get(id) === save) setHeld(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
      });
    saves.current.set(id, save);
  }, THRESHOLD_PX);
  return { lines: lines.map(line => (drag?.key === line.id ? { ...line, level: drag.price } : line)), start, error: update.error };
}
