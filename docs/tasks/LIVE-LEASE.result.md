# LIVE-LEASE result

## What changed
- `apps/api/src/modules/live/application/live-subscriptions.ts`: each subscription records whether it took a lease and returns exactly that one; a subscription removed while `acquire` is pending returns the lease when `acquire` resolves.
- Same file: seconds leases are tracked the same way; a subscription removed during `acquire` or `acquireSeconds` returns what it took, reads and emits nothing, and gets an `INVALID` ack.
- `apps/api/src/modules/live/application/live-subscriptions.spec.ts`: seven tests.

## Tests
- `releases one lease per subscription when two share an instrument`
- `releases every lease of a socket on disconnect`
- `does not release a lease it never took when acquire fails`
- `releases the lease when the socket disconnects while acquire is pending`
- `releases a seconds lease only when it was taken`
- `does not take a seconds lease for a subscription removed while acquiring`
- `returns a seconds lease acquired after its subscription was removed`

`pnpm exec vitest run apps/api/src/modules/live`: 6 files, 54 tests passed.

`pnpm check:code`: exit 0 (unit 2933 passed, 2 skipped; integration 155 passed, 2 skipped; no dependency violations; 0 clones).

## Versions installed
None.

## Deviations from the brief, and why
- Added a fourth test and the pending-acquire release. With only "set `leased` after `await`", a disconnect, unsubscribe or resync during `acquire` would leave the lease held for good.

## Follow-ups
- `RequestSubscription.acquire`: if the first caller's `leases.add` fails, it deletes the whole count, including callers that joined while it was pending.
