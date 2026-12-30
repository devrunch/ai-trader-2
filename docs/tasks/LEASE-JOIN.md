# LEASE-JOIN: callers that join a pending lease share its outcome

Branch: `task/LEASE-JOIN-pending` from `task/TODO-notes` (it carries TODO edits this task builds on).

## Problem

`apps/api/src/modules/market-data/application/request-subscription.ts`, `acquire`: the first caller for an instrument sets the count to 1 and awaits `leases.add`. A second caller arriving meanwhile sees count 1, sets 2 and returns at once, before the add has finished. If the add then fails, the first caller deletes the whole count and throws. The second caller has already been told it holds a lease, so its subscription gets no live data and nothing says why. Its later `release` sees count 0 and does nothing. `acquireSeconds` has the same shape (`secondRefs`, `seconds.add`).

## Do

1. Keep one pending `add` promise per instrument (and per `instrument|interval` for seconds). Callers that join while it is pending increment the count and await that same promise.
2. If the add fails, every caller waiting on it throws the same error, and the count goes back to what it was before they joined (no stale count, no lease).
3. A caller that joins after the add succeeded returns at once, as today.
4. `release` / `releaseSeconds` behaviour is unchanged.

## Tests (write first, see them fail) in `request-subscription.spec.ts`

- `a caller that joins a pending lease fails when the lease fails`: `leases.add` held on a deferred promise; call `acquire('NSE:A')` twice; reject the add: both reject; a following `release('NSE:A')` does not call `leases.remove`; a following `acquire('NSE:A')` calls `leases.add` again.
- `a caller that joins a pending lease waits for it`: second `acquire` stays pending until the add resolves, then both resolve; `leases.add` called once.
- The same two for `acquireSeconds` / `seconds.add`.

## Done when

- The tests pass; `pnpm exec vitest run apps/api/src/modules/market-data/application/request-subscription.spec.ts` green; `pnpm lint`, `pnpm typecheck` clean.
- `pnpm check:code` exits 0 once at the end.
- `docs/tasks/LEASE-JOIN.result.md` written (AGENTS.md sections). Remove the `RequestSubscription.acquire` row from `docs/TODO.md` "Pending build work". Commit on the branch; do not merge or push.

Requirement: SRD §8.1 (degrade one feature, never silently). No UI change.
