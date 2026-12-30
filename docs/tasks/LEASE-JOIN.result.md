# LEASE-JOIN result

## What changed
- `apps/api/src/modules/market-data/application/request-subscription.ts`: one pending `add` per instrument (and per `instrument|interval`); joiners await it and share its error.
- `apps/api/src/modules/market-data/application/request-subscription.spec.ts`: five tests.
- `docs/TODO.md`: removed the `RequestSubscription.acquire` row.

## Tests
- a caller that joins a pending lease fails when the lease fails
- a caller that joins a pending lease waits for it
- a caller that joins a pending seconds lease fails when the lease fails
- a caller that joins a pending seconds lease waits for it
- a lease released while pending does not clear its replacement when it fails

`pnpm exec vitest run apps/api/src/modules/market-data/application/request-subscription.spec.ts`: 8 passed.
`pnpm check:code`: exit 0.

```
 Test Files  396 passed | 1 skipped (397)
      Tests  2938 passed | 2 skipped (2940)
 Test Files  34 passed (34)
      Tests  155 passed | 2 skipped (157)
```

## Versions installed
None.

## Deviations from the brief, and why
- Added the fifth test. Releasing while an add is pending lets a second add start for the same instrument; the first one failing must not clear the second's count.
- Tests use a local `deferred` helper: `Promise.withResolvers` is outside the API's TypeScript lib.

## Follow-ups
- A release that reaches zero while `add` is pending calls `remove` before the add finishes, so the store could apply them out of order and keep a lease nobody holds. Unchanged here (release behaviour was out of scope).
