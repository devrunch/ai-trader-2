# FUT-SEARCH result

## What changed
- `apps/api/src/modules/instruments/infrastructure/futures-query.ts` (new): strips futures words, tells a futures contract apart, orders a futures family.
- `apps/api/src/modules/instruments/infrastructure/minisearch-index.ts`: groups futures by underlying at rebuild; a futures query maps each match to its underlying's futures.

## Tests
`pnpm exec vitest run --project api minisearch-index.spec`: 18 passed, 1 skipped (3 new, RED first with `[]`):
- finds an index's futures for "nifty 50 fut", the continuous ones first, then each month by expiry
- finds commodity futures for "gold fut" and leaves out spot gold and options
- lists continuous futures for "fut" alone, and leaves other searches as they were

## Versions installed
None.

## Deviations from the brief, and why
None.

## Judgment calls
- Cause: search ANDs every word; futures carry only the root name ("NIFTY") and the broker symbol (`NIFTY26JANFUT`, one token), so "50" and "fut" matched nothing.
- Futures words act as a type, not text, so "fut nifty" and "NIFTY FUT" work the same.

## Follow-ups
- "nifty50 fut" (no space) and the half-typed "nifty fu" still find nothing.
- "nifty fin service fut" finds no futures: the index id is CNXFINANCE, the futures' underlying is FINNIFTY.
