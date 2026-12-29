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

Contract, domain, application and web specs beside their code; integration specs `apps/api/test/user-alerts-*.int-spec.ts`.

`pnpm check:code` → exit 0.

```
unit + coverage:  390 files passed, 1 skipped; 2838 tests passed, 2 skipped
integration:      34 files passed; 155 tests passed, 2 skipped
perf:             4 passed
depcruise:        no violations (1452 modules)
jscpd:            0 clones
sandbox pytest:   42 passed
```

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

- **Evaluator-stale banner** (`Alerts are running late. They will catch up.`): staleness is only on `/ready`; no web API carries it.
- **Over-cap sentence** (`Live checks are on for 10 symbols…`): the API exposes neither the cap nor why an alert is on the minute path. Rows show `Live` / `Every minute`.
- MACD divergence oscillator choice (line or histogram), pivot lengths and bar range: defaults only; editing keeps stored values. Labels needed.

## Follow-ups

- Expose evaluator staleness and the live-symbol cap to the web.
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
| `Nothing matches.` | tab, search or filter with no rows |
| `Alerts list` | screen-reader label, list |
| `Close` | screen-reader label, toast button |
| `Delete task <title>` | screen-reader label, agent window |

Indicator names, plot and setting names come from the indicator catalogue.
