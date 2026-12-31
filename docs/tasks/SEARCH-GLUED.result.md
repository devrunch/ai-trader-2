# SEARCH-GLUED result

Live check after SMART-SEARCH: "niftyfut" returned NSE:NIFTYAUTO first. On the full list the plain search found loose matches ("niftyaut"), so the glued retry never ran.

## What changed
- `derivative-query.ts`: `asksGlued` spots a futures word glued to a name ("niftyfut") or a number glued to letters ("25000ce").
- `minisearch-index.ts`: those are read as derivative queries before the plain search; "input" and other words ending in "put"/"call" are left alone.

## Tests
`pnpm exec vitest run --project api instruments`: 121 passed, 1 skipped. New, RED first with NIFTYAUTO: reads "niftyfut" as NIFTY futures even when a near name matches loosely, and leaves words like "input" alone.

## Deviations, versions, follow-ups
None.
