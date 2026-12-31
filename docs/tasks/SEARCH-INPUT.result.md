# SEARCH-INPUT result

Live check after HIST-TONES: "input" returned NSE:INFY put options. Nothing is named "input", so the last retry split it into "in put".

## What changed
- `apps/api/src/modules/instruments/infrastructure/derivative-query.ts`: only futures words split off letters ("niftyfut"). A call or put word counts glued only to a number ("1500put", "25000ce").

## Tests
`pnpm exec vitest run --project api instruments`: 122 passed, 1 skipped. New, RED first with the live result: never reads a word that only ends in "put" or "call" as options: "input", "infycall".

## Deviations, versions, follow-ups
None.
