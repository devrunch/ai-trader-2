# AGENT-MOVES result

## What changed
- `apps/api/src/modules/agent/agent.module.ts`: move watches read `changePct` with `{ fromNewest: true }`, so the window ends at the newest stored bar (delayed US data) instead of the wall clock; a symbol whose newest bar is over 20 minutes old reports no move.
- `docs/TODO.md`: item removed.

## Tests
No new test: the change is Nest factory wiring, which has no unit specs here. `fromNewest` behaviour is pinned in `apps/api/src/modules/market-data/application/minute-bars.spec.ts` (delayed US +3 %, lagging feed → null). `pnpm check:code` via `scripts/task/finish.sh`.

## Versions installed
None.

## Deviations from the brief, and why
No brief; manager fix from docs/TODO.md.

## Follow-ups
None.
