import { useState } from 'react';
import { SymbolSearchDialog } from '../symbol-search';
import { SELECT } from './fields';

export function SymbolField({ symbol, onSelect }: { symbol: string; onSelect: (symbol: string) => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label={`Symbol ${symbol}`} className={`${SELECT} px-2 font-semibold hover:bg-muted`} onClick={() => { setOpen(true); }}>{symbol}</button>
    {open && <SymbolSearchDialog initial="" onClose={() => { setOpen(false); }} onSelect={onSelect} />}
  </>;
}
