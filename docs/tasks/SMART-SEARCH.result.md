# SMART-SEARCH result

## What changed
- `apps/api/src/modules/instruments/infrastructure/derivative-query.ts` (new, replaces `futures-query.ts`): reads futures, call/put/option words, months, years, strikes; splits glued words.
- `apps/api/src/modules/instruments/infrastructure/minisearch-index.ts`: futures and options grouped by underlying at rebuild; derivative queries filter that family; a query that finds nothing is retried with glued and half-typed words split; continuous futures follow their underlying.

## Tests
`pnpm exec vitest run --project api instruments`: 120 passed, 1 skipped. 4 new (RED first):
- finds options by strike and call or put
- finds a month's contracts
- reads words typed together or half typed
- shows the continuous futures right after their underlying without asking

## Versions installed
None.

## Deviations from the brief, and why
None.

## Judgment calls
- Retries (half-typed word, bare number as strike, glued split) run only when the plain search finds nothing, so ordinary names never change meaning.
- A month word counts only after the name ("may" first stays a name).
- A name that matches several underlyings lists each one's contracts in rank order ("nifty dec fut": NIFTY, then BANKNIFTY via the "NIFTY BANK" alias).
- Options without a strike list nearest expiry, then lowest strike: the index has no spot price to centre on.

## Follow-ups
- Option lists could centre on the at-the-money strike once search can read a last price.
- "nifty fin service fut" finds no futures: index id CNXFINANCE, futures underlying FINNIFTY.
