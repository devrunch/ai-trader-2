# FUT-SEARCH: "nifty 50 fut" finds futures

Owner report (2026-12-31): users search futures as "nifty 50 fut"; the list is empty.

## Do
- A query with `fut`, `futs`, `future` or `futures` returns the futures of what the other words find: continuous (`1!`, `2!`) first, then live months by expiry, then expired ones.
- `fut` alone lists the popular instruments' futures.
- Queries without those words rank as before.

## Done when
- Specs cover "nifty 50 fut", "bank nifty fut", "gold fut" and "fut" alone; `pnpm check:code` exits 0.
