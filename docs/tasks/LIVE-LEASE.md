# LIVE-LEASE: release one lease per live subscription

Branch: `task/LIVE-LEASE-release` from `main`.

## Problem

`apps/api/src/modules/live/application/live-subscriptions.ts`: `subscribe` calls `data.acquire(instrumentId)` once per subscription. `remove` calls `data.release(instrumentId)` only when the last subscription for that instrument goes (`ids.size === 0`). `RequestSubscription` (market-data) counts references, so two subscriptions on one instrument count 2 and are released once: the count stays at 1 and the `md:subs` lease is renewed until the API restarts. The instrument stays subscribed upstream (vendor slots) forever. `LivePrices` (alerts) shares the same counter, so it is not freed either.

Second case: when `acquire` throws, the `catch` in `subscribe` calls `remove`, which may release a lease this subscription never took (dropping someone else's count).

## Do

1. Track on each `Subscription` whether its `acquire` succeeded (`leased: boolean`). Set it right after `await this.data.acquire(instrumentId)` returns.
2. In `remove`, call `await this.data.release(sub.instrumentId)` once for that subscription when `sub.leased` is true, regardless of how many other subscriptions share the instrument. Keep the existing `byInstrument` / `lastSeq` cleanup when the set empties.
3. Keep the release failure handling as it is today (a resync's `remove` already swallows; unsubscribe/disconnect propagate). Do not change `RequestSubscription`.

## Tests (write first, see them fail) in `live-subscriptions.spec.ts`

- `releases one lease per subscription when two share an instrument`: subscribe twice to `NSE:TEST` on one socket, unsubscribe both: `release` called 2 times. Unsubscribe only the first: `release` called 1 time.
- `releases every lease of a socket on disconnect`: two subscriptions on `NSE:TEST`, `disconnect`: `release` called 2 times.
- `does not release a lease it never took when acquire fails`: `acquire` rejects: `subscribe` rejects and `release` is not called.
- The existing `resync removes the subscription …` test still expects 3 releases.

## Done when

- The tests above pass; `pnpm exec vitest run apps/api/src/modules/live` green; `pnpm lint`, `pnpm typecheck` clean.
- `pnpm check:code` exits 0 once at the end.
- `docs/tasks/LIVE-LEASE.result.md` written (AGENTS.md sections). Commit on the branch; do not merge or push.

Requirement: SRD §8.1 (resilience, lease per subscription). No UI change.
