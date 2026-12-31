# SEARCH-EXACT result

Found by the live search battery after the SEARCH-PROOF deploy (mybkwuc7, 31 Dec 2026).

## What changed
- `apps/api/src/modules/instruments/infrastructure/minisearch-index.ts`: an exact ticker or alias match now ranks above popularity, so "goldm" finds `MCX:GOLDM1!` before the popular `MCX:GOLD1!`. A glued query ("nifty50") also puts first whatever its split form names exactly once the spaces are removed (`namedAs`).
- `apps/api/src/modules/instruments/infrastructure/sources/kite/kite-mapping.ts`: Kite's index row "BSE INDEX BANKEX" maps to `BSE:BANKEX`, the BANKEX futures' underlying. It was `BSE:BSEINDEXBANKEX` before.
- `docs/TODO.md`: T18, the live SENSEX/BANKEX derivatives check.

## Tests
- `minisearch-index.spec.ts`: "an exact name beats a popular near match: "goldm" and "goldm fut" find the mini contract, not GOLD"; "reads a name typed without its space before longer names that start the same: "nifty50" is NIFTY 50, not NIFTY500".
- `kite-mapping.spec.ts`: the BANKEX index row maps to `BANKEX` with alias "BSE INDEX BANKEX".
- `pnpm exec vitest run --project api instruments`: 128 passed, 1 skipped. Both new tests failed first.

## Live misses this fixes (before)
- "goldm fut", "silverm fut" and "crudeoilm fut" returned GOLD, SILVER and CRUDEOIL.
- "nifty50" returned NIFTY500 first.
- "bankex" returned only futures. The index sat under `BSE:BSEINDEXBANKEX`.

## Judgment calls
- Exact before popular: when a popular symbol and another symbol both match exactly, popularity still breaks the tie ("gold" stays `MCX:GOLD1!`, then `OANDA:XAUUSD`, then `NYSE:GOLD`).
- Changing the BANKEX index id: the next refresh drops `BSE:BSEINDEXBANKEX`. A saved chart or watchlist on the old id would stop resolving. That id was unreachable from futures and unlikely to be in use.

## Follow-ups
- A manual `instruments-refresh` on mybkwuc7 logged `slow instrument refresh step` (kite, apply, 29.7 s). In the same seconds `/api/v1/desk/runs` failed with `Command timed out` (500), and searches took 1.3–1.6 s. The apply step likely blocks the event loop long enough for Redis commands to time out. The BFO options added rows. Same window at the 07:00 IST run. Fix: apply in yielding chunks, or rebuild the index off the request path.
- `NSE:CNXFINANCE` (NIFTY FIN SERVICE) and the NIFTY MID SELECT index have the same split from their futures roots (FINNIFTY, MIDCPNIFTY). Their futures already carry the index name as an alias. Renaming the index ids is a separate call because charts may use them.
