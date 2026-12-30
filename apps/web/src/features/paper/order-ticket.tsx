import { useState } from 'react';
import { ApiError } from '../../shared/api/api-error';
import { Button } from '../../shared/ui/button';
import { describeOrder, formatMoney } from './paper-format';
import { useTradingMode } from './state/trading-mode';
import { defaultProduct, ORDER_TYPES, productsFor } from './ticket-rules';
import { useOrderTicket, type TicketValues } from './use-paper';
import { useInstrumentInfo } from '../../shared/api/use-instrument';
import { useTicketLevels } from './use-ticket-levels';

const field = 'rounded-md border bg-background px-2 py-1 text-sm';

/** The paper order ticket: market, limit, SL-M and SL orders, the product the instrument allows, lots for F&O, and an optional stop loss, target and trailing stop. */
export function OrderTicket({ symbol, initialSide = 'buy' }: { symbol: string; initialSide?: TicketValues['side'] }) {
  const info = useInstrumentInfo(symbol);
  const instrument = info.data?.instrument;
  const lotSize = instrument && instrument.lotSize > 1 ? instrument.lotSize : 1;
  const { intraday, requireStop, setRequireStop } = useTradingMode();
  const { values, update, submit, place } = useOrderTicket(symbol, initialSide, lotSize, defaultProduct(intraday, instrument?.type));
  const lots = Number(values.quantity);
  const { levels, pending, risk } = useTicketLevels(symbol, values, instrument, lots * lotSize);
  const [blocked, setBlocked] = useState<string | null>(null);
  const currency = instrument?.currency ?? 'INR';
  const result = place.data?.order;
  const products = productsFor(instrument?.type);
  const input = (key: keyof TicketValues, label: string, hint?: string, price?: number | null) => <label className="grid gap-1 text-xs">{label}
    <input className={field} inputMode="decimal" placeholder={hint} value={values[key]} onChange={event => { update({ [key]: event.target.value }); }} />
    {values.levelsIn === 'points' && price != null && <span className="text-muted-foreground">= {formatMoney(price, currency)}</span>}
  </label>;
  const onSubmit = () => {
    const reason = pending ? 'Waiting for a price to work out the stop loss and target.'
      : requireStop && levels.stopLoss === null && values.trailBy.trim() === '' ? 'Add a stop loss or a trailing stop first.' : null;
    setBlocked(reason);
    if (reason === null) submit(levels);
  };
  return <form aria-label="Paper order" className="space-y-2" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
    <div className="flex gap-1">
      {(['buy', 'sell'] as const).map(side => <Button key={side} type="button" size="xs" variant={values.side === side ? 'default' : 'outline'}
        aria-pressed={values.side === side} onClick={() => { update({ side }); }}>{side === 'buy' ? 'Buy' : 'Sell'}</Button>)}
      <span className="ml-auto truncate text-xs text-muted-foreground">{instrument?.id ?? symbol}</span>
    </div>
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-xs">Type
        <select className={field} value={values.type} onChange={event => { update({ type: ORDER_TYPES.find(t => t.value === event.target.value)?.value ?? 'market' }); }}>
          {ORDER_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs">Product
        <select className={field} value={products.some(p => p.value === values.product) ? values.product : 'MIS'}
          onChange={event => { update({ product: products.find(p => p.value === event.target.value)?.value ?? 'MIS' }); }}>
          {products.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </label>
      <div className="grid gap-1 text-xs">
        <label className="grid gap-1">{lotSize > 1 ? 'Lots' : 'Quantity'}
          <input className={field} inputMode="numeric" value={values.quantity} onChange={event => { update({ quantity: event.target.value }); }} />
        </label>
        {lotSize > 1 && Number.isFinite(lots) && <span className="text-muted-foreground">= {String(lots * lotSize)} units (lot {String(lotSize)})</span>}
      </div>
      {(values.type === 'stop' || values.type === 'stop_limit') && input('triggerPrice', 'Trigger price')}
      {(values.type === 'limit' || values.type === 'stop_limit') && input('limitPrice', 'Price')}
      <div role="group" aria-label="Stop and target in" className="col-span-2 flex items-center gap-1 text-xs text-muted-foreground">Stop and target in
        {(['price', 'points'] as const).map(unit => <Button key={unit} type="button" size="xs" variant={values.levelsIn === unit ? 'default' : 'outline'}
          aria-pressed={values.levelsIn === unit} onClick={() => { update({ levelsIn: unit }); }}>{unit === 'price' ? 'Price' : 'Points'}</Button>)}
      </div>
      {input('stopLoss', 'Stop loss', values.levelsIn === 'points' ? 'points, optional' : 'optional', levels.stopLoss)}
      {input('target', 'Target', values.levelsIn === 'points' ? 'points, optional' : 'optional', levels.target)}
      {input('trailBy', 'Trailing stop', 'points, optional')}
    </div>
    {risk && <p className="text-xs text-muted-foreground">Risk {formatMoney(risk.risk, currency)}{risk.reward === null ? '' : ` · Reward ${formatMoney(risk.reward, currency)}`}
      {risk.rewardRisk === null ? '' : ` · reward:risk ${risk.rewardRisk.toFixed(2)}`}</p>}
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <input type="checkbox" checked={requireStop} onChange={event => { setRequireStop(event.target.checked); }} />Always require a stop loss
    </label>
    <Button type="submit" size="sm" className="w-full" disabled={place.isPending}>{place.isPending ? 'Placing…' : `Place paper ${values.side}`}</Button>
    {blocked !== null && <p role="alert" className="text-xs text-down">{blocked}</p>}
    {place.isError && <p role="alert" className="text-xs text-down">{place.error instanceof ApiError ? place.error.message : 'Order not placed'}</p>}
    {result && <p role="status" className={`text-xs ${result.status === 'rejected' ? 'text-down' : 'text-muted-foreground'}`}>{describeOrder(result)}</p>}
  </form>;
}
