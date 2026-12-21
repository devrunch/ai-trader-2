import { create } from 'zustand';
import { safeStorage } from '../../../shared/state/safe-storage';

const INTRADAY = 'aitrader.paper.intraday';
const REQUIRE_STOP = 'aitrader.paper.requireStop';

interface TradingMode {
  intraday: boolean;
  /** The ticket refuses an order with neither a stop loss nor a trailing stop. Off unless the user turns it on. */
  requireStop: boolean;
  setIntraday: (intraday: boolean) => void;
  setRequireStop: (requireStop: boolean) => void;
}

/** Intraday on: new orders are MIS (squared off at the session cut-off). Off: overnight, CNC for shares, NRML for the rest. Both remembered on this device. */
export const useTradingMode = create<TradingMode>(set => ({
  intraday: safeStorage.get(INTRADAY) !== 'false',
  requireStop: safeStorage.get(REQUIRE_STOP) === 'true',
  setIntraday(intraday) {
    safeStorage.set(INTRADAY, String(intraday));
    set({ intraday });
  },
  setRequireStop(requireStop) {
    safeStorage.set(REQUIRE_STOP, String(requireStop));
    set({ requireStop });
  },
}));
