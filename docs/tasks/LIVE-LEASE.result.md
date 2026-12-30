# LIVE-LEASE result

## What changed
- `apps/api/src/modules/live/application/live-subscriptions.ts`: each subscription records whether it took a lease and returns exactly that one; a subscription removed while `acquire` is pending returns the lease when `acquire` resolves.
- `apps/api/src/modules/live/application/live-subscriptions.spec.ts`: four tests.

## Tests
- `releases one lease per subscription when two share an instrument`
- `releases every lease of a socket on disconnect`
- `does not release a lease it never took when acquire fails`
- `releases the lease when the socket disconnects while acquire is pending`

`pnpm exec vitest run apps/api/src/modules/live`: 6 files, 51 tests passed.

`pnpm check:code`: exit 0 (unit 2930 passed, 2 skipped; integration 155 passed, 2 skipped; no dependency violations; 0 clones).

## Versions installed
None.

## Deviations from the brief, and why
- Added a fourth test and the pending-acquire release. With only "set `leased` after `await`", a disconnect, unsubscribe or resync during `acquire` would leave the lease held for good.

## Follow-ups
- Seconds leases have the same two faults: `remove` calls `releaseSeconds` even when `acquireSeconds` failed or never ran (can drop another subscription's count), and a subscription removed during `acquire` still goes on to call `acquireSeconds`, which is then never released.
- `RequestSubscription.acquire`: if the first caller's `leases.add` fails, it deletes the whole count, including callers that joined while it was pending.
