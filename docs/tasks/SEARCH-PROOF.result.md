# SEARCH-PROOF result

Owner: "make it client proof" (2026-12-31).

## What changed
- `kite.source.ts`: also fetches BFO (BSE derivatives: SENSEX, BANKEX futures and options).
- `kite-mapping.ts`: BFO maps to `BSE:` ids like NFO to `NSE:`; index futures and their continuous contracts carry the index's name as an alias (NIFTY 50, NIFTY BANK, NIFTY FIN SERVICE, NIFTY MID SELECT, NIFTY NEXT 50).
- `minisearch-index.ts`: options asked without a strike list nearest the middle strike of each expiry first.
- Fixture `kite/fixtures/bfo.csv` (5 rows).

## Tests
`pnpm exec vitest run --project api instruments`: 126 passed, 1 skipped. New, RED first:
- maps BSE derivatives (BFO) to BSE ids with a continuous SENSEX1!
- names index futures after their index, so "nifty fin service" reaches FINNIFTY
- finds BSE index futures and options: "sensex fut", "sensex 81500 ce", "bankex fut"
- lists options asked without a strike around the middle strike of each expiry, where at the money sits
- kite source fetches the five exchanges, BSE derivatives (BFO) included
Changed on purpose: NIFTY futures aliases now include "NIFTY 50"; "nifty ce" now starts at the middle strike.

## Versions installed
None.

## Deviations from the brief, and why
None.

## Judgment calls
- The middle listed strike stands in for at the money: search has no live price, and exchanges list strikes either side of it.
- Index-name aliases go on futures and continuous contracts only, not on every option, to keep the index small; options are reached through their underlying.

## Follow-ups
- SENSEX/BANKEX charts and live ticks need checking with Zerodha connected (add to T17).
