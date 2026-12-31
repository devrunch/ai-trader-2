# SEARCH-INPUT result

Live check after HIST-TONES: "input" returned NSE:INFY put options. Nothing is named "input", so the last retry split it into "in put".

## What changed
- `apps/api/src/modules/instruments/infrastructure/derivative-query.ts`: only futures words split off letters ("niftyfut"). A call or put word counts glued only to a number ("1500put", "25000ce").

## Tests
`pnpm exec vitest run --project api instruments`: 122 passed, 1 skipped. New, RED first with the live result: never reads a word that only ends in "put" or "call" as options: "input", "infycall".

## Deviations, versions, follow-ups
None.

## Also on this branch: chat card flake
- Cause: four chat specs mocked `GET /agent/actions/:id` as always pending. The card query refetches (`staleTime: 0`), and under full `check:code` load that stale read landed after Apply and turned the card back to pending before the test looked for "applied". The real server returns the applied card.
- Fix: those fake servers keep the card's state (`chat.spec.tsx` add-indicator, Pine and place-order; `chat-indicator-cards.spec.tsx` delete-alert), as the passing specs already did. No wait or timeout changed.
- Removed the TODO row for the flake.
