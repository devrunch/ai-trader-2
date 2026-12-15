import { useTradingMode } from './state/trading-mode';

/** One switch for the trading style: Intraday sends MIS orders, squared off at the session cut-off; off sends overnight orders. */
export function IntradaySwitch() {
  const { intraday, setIntraday } = useTradingMode();
  return <button type="button" role="switch" aria-checked={intraday} aria-label="Intraday"
    title={intraday ? 'New orders are intraday (MIS) and close automatically at the session cut-off' : 'New orders are held overnight (CNC for shares, NRML otherwise)'}
    className="flex items-center gap-1.5 text-xs text-muted-foreground" onClick={() => { setIntraday(!intraday); }}>
    <span className={`relative h-4 w-7 rounded-full transition-colors ${intraday ? 'bg-accent' : 'bg-muted'}`}>
      <span className={`absolute top-0.5 size-3 rounded-full bg-white transition-all ${intraday ? 'left-3.5' : 'left-0.5'}`} />
    </span>
    <span className={intraday ? 'text-foreground' : ''}>Intraday</span>
  </button>;
}
