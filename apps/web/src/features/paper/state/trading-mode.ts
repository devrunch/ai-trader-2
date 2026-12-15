import { create } from 'zustand';
import { safeStorage } from '../../../shared/state/safe-storage';

const KEY = 'aitrader.paper.intraday';

/** Intraday on: new orders are MIS (squared off at the session cut-off). Off: overnight, CNC for shares, NRML for the rest. Remembered on this device. */
export const useTradingMode = create<{ intraday: boolean; setIntraday: (intraday: boolean) => void }>(set => ({
  intraday: safeStorage.get(KEY) !== 'false',
  setIntraday(intraday) {
    safeStorage.set(KEY, String(intraday));
    set({ intraday });
  },
}));
