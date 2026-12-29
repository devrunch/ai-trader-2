# ALERTS-1: alerts, phase 1 (Tasks 1–13)

Branch `task/ALERTS-alerts`. Not pushed or merged. **Deploy waits on the owner approving the wording below.**

## What changed

- `packages/contracts/src/alert.ts`, `watch-match.ts`: alert conditions, frequencies, API schemas, push payload, shared news/event matching. `AlertCreateSchema` removed from `agent.ts`.
- `apps/api/drizzle/0049_user_alerts.sql`: `user_alerts` and `user_alert_fires`; active and paused agent alerts move over (with reported news/event ids) and the old tasks are cancelled.
- `modules/user-alerts`: evaluation domain (crossings, ranges, moves, indicator, divergence, news/event), `v1/alerts` API with a 200-active cap, one-minute evaluator with catch-up replay, live-tick path (10 symbols per user), fire delivery (notification, push, email), readiness check `user-alerts`.
- `modules/indicators`: MACD divergence on confirmed pivots.
- `modules/live`: price watch facade and per-user socket push.
- `modules/agent`: `createAlert` goes through `user-alerts`; the old alert route is gone.
- Web `features/alerts`: `/alerts` page (form, status tabs, search, type filter, bulk actions, IST log, desktop-notification button), nav tab with unseen badge, toasts, sound and browser notification, data hooks. The terminal widget uses the same form and list.
- Web `features/chat`: reply buttons and the trade-plan card create alerts through `POST v1/alerts`.
- Web `features/agent-window/task-list.tsx`: the assistant's task list, moved from alerts.

## Tests

Spec files:

- contracts: `alert`, `watch-match`
- `user-alerts`: `controller`, `user-alerts`, `alert-firer`, `minute-evaluator`, `tick-watcher`, `crossing`, `describe`, `evaluate`, `limits`, `alert-evaluator.job`, `drizzle-fire.store`, `market-readers`, `redis-alert-changes`, `tick-watcher.lifecycle`
- other API: `divergence`, `live-prices`, `redis-user-push`, `live.gateway`, `notifications`, `email-reports`, agent `power-tools`, `agent-tasks`, `tool-tokens`, `watch`
- integration: `user-alerts-migration`, `user-alerts-store`
- web: `alerts`, `alerts-page`, `use-alerts`, `alert-push`, `alerts-route`, `app-shell`, `live-client`, `home`, `focus-panel`, `task-list`, `chat-view`, `trade-plan-card`

Named by the Task 13 brief: `creates a MACD divergence alert from the form`, `filters the list by status tab`, `pauses selected alerts in bulk`, `shows the log with IST times`, `shows the nav badge with the unseen count`.

Added after review: `shows user alerts on Home`, `shows the user's live alerts on the stock in focus`, `reports a late evaluator, the live-symbol cap and which alerts the cap holds back`, `marks only the alerts the per-user cap holds back, not bar-close ones or refused leases`, `shows the late banner when the evaluator is stale`, `explains why an alert is checked every minute`, `sends the minutes to wait after an event release`, `repeats a news|event alert every time by default`, `says why an indicator alert cannot be created while the catalogue is missing, and retries`, `opens an alert's chart in the terminal at 5 minutes when it names no interval`.

`pnpm check:code` → exit 0 (after the final review fixes).

```
unit + coverage:  392 files passed, 1 skipped; 2870 tests passed, 2 skipped
integration:      34 files passed; 155 tests passed, 2 skipped
perf:             4 passed
depcruise:        no violations (1456 modules)
jscpd:            0 clones
sandbox pytest:   63 passed
```

## Changes after the Task 13 review

- Home "Watching for you" and the agent window's focus panel read user alerts as well as agent tasks.
- `UserAlertList` carries `evaluatorStale` (same heartbeat as readiness) and `tickSymbolsPerUser`; `UserAlert` carries `overCap`. The list shows the late banner and the over-cap sentence.
- Event alerts have "Minutes after release" again; news and event alerts default to every time.
- The form says when the indicator catalogue is loading or failed.

## Changes after the final review

- A price-level alert is armed from the last price on create, edit, resume and copy, so a gap through the level fires. Without a price, and for bar-close levels with an interval, the first observation arms.
- After a restart or feed gap, the live path does not judge an alert until the minute job has replayed it from its stored cursor.
- Migration 0049 starts the replay at the migration (`last_checked_at = now()`).
- % move alerts count their window back from the newest stored minute (at most 20 minutes old), so delayed feeds fire.
- The alert email is limited per alert, not per user.
- "Delete selected" asks `Delete {N} alerts?` (`Delete` / `Cancel`).
- A pause, edit or delete made during a minute run stops that run's fire; a delete or pause answers after the live updates in flight; editing a news or event alert keeps its reported ids.

Still open from the review:

- A slow run is cut off in the same group order each time.
- "email" can be ticked with no address on file (needs wording).
- A thin symbol's fires can read "Caught up late".
- The assistant's own move watcher still counts its window from the clock, so it misses delayed US moves.
- Migrated price alerts arm on their first observation, not from a price.

## Versions installed

None.

## Deviations from the brief, and why

- The terminal widget no longer lists the assistant's tasks; they stay in the agent window.
- The agent window's task list lost its All / Alerts / Tasks tabs: the migration cancels alert tasks, so the Alerts tab could only be empty.
- `task-list.tsx` moved out of `features/alerts`: chat now imports alerts, and leaving it there made a cycle.
- `AlertCreateSchema` was deleted in Task 13, not Task 11, so every commit type-checks.
- Fire first, then save the evaluation; fire keys are unique, so a retry cannot deliver twice.
- Crossovers follow TradingView: resting exactly on a level does not fire.
- "Once per bar close" price alerts run on the minute path only.
- The live tick path saves when an alert fires, not only when its side changes.

## Not in the UI yet

- MACD divergence oscillator choice (line or histogram), pivot lengths and bar range: defaults only; editing keeps stored values. Labels needed.

## Follow-ups

- `/alerts` is in the initial bundle (+10 KB gzip): splitting it needs the route to import past the feature's `index.ts`.
- `create` does not check that the symbol, indicator or plot exists; a mistyped alert never fires.
- The assistant cannot list or cancel user alerts yet (Task 16).
- Cap serialisation, watcher reload and readiness assume one API instance.
- Existing `LiveSubscriptions` lease leak: acquires per subscription, releases once per instrument.
- Not tried in a real browser against the API.
- Manager: `architecture/` and `docs/TODO.md` need the new module, routes and readiness check.

## Wording for owner

Rendered as given from the server: alert titles and fire text (crosses above/below, enters/exits a–b, moves up N% in 15m, `News: …`, `Event: …`), `This alert has expired. Edit it to start it again.`, `Alert not found`.

| String | Where |
|---|---|
| `Price crosses`, `Price range`, `Price move`, `Indicator value`, `Indicator lines`, `Price and indicator`, `News`, `Event` | condition type, form and filter |
| `crosses above`, `crosses below`, `crosses`, `moves up`, `moves down`, `moves`, `enters`, `exits` | direction dropdown |
| `level`, `low`, `high`, `percent`, `minutes` (placeholders; capitalised as screen-reader labels) | form number fields |
| `Symbol <name>`, `Condition`, `Direction`, `Interval`, `Indicator`, `Plot`, `Other plot` | screen-reader labels, form |
| `Market`, `All`, `India`, `US`, `Forex`, `Commodities`, `Crypto`, `Symbols`, `NSE:RELIANCE, …`, `Keywords`, `keywords`, `Minimum impact`, `High`, `Medium`, `Low` | news fields |
| `Countries`, `USD, INR`, `Title contains`, `title contains` | event fields |
| `Edit alert`, `Save`, `Cancel` | form while editing |
| `Alert not saved` | form or list error without a server message |
| `Show`, `Type`, `All` | status tabs label, type filter |
| `Pause selected`, `Resume selected`, `Delete selected` | list, when rows are ticked |
| `select <title>` | screen-reader label, row checkbox |
| `resume` | paused or fired row |
| `active`, `paused`, `fired`, `expired` | state on a row |
| `Loading indicators…`, `Could not load indicators.` | form, indicator conditions |
| `Minutes after release` | screen-reader label, event field (the old widget's) |
| `Alerts` | row label in the agent window's focus panel |
| `Nothing matches.` | tab, search or filter with no rows |
| `Alerts list` | screen-reader label, list |
| `Close` | screen-reader label, toast button |
| `Delete task <title>` | screen-reader label, agent window |

Indicator names, plot and setting names come from the indicator catalogue.
