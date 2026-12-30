# ALERTS-2: alerts on the chart (phase 2, Tasks 14–15)

## What changed

MACD Divergence and drawings (Task 14):

- `packages/contracts/src/indicator.ts`: `IndicatorDrawingSchema`; optional `drawings` on result and live update (a full set: replace; `[]` clears; absent keeps).
- `packages/contracts/src/alert.ts`: `MACD_DIVERGENCE_DEFAULTS`, shared by the alert and the indicator.
- `modules/indicators/**`: `macddiv` built-in, `drawings` and `check` hooks on built-ins, drawings from closed bars only.
- `modules/market-data/application/forming-since.ts`: one closed-bar rule for chart and alerts.
- `modules/live/**`: redraws the divergences over the full 500 bars when a bar closes; a failed redraw is logged and keeps the old lines.

Chart (Task 15):

- `features/chart/indicator-layer.ts`, `lwc-chart.ts`: divergence lines and labels on the price and indicator panes (`--up` / `--down`).
- `features/chart/chart-alerts.tsx`: alert lines, fire text on hover, add-alert menu, + button and dialog.
- `features/chart/alert-lines.ts`, `alert-handles.tsx`: active price alerts as draggable levels, saved on drop.
- `features/chart/alert-markers.ts`: markers on the bars where alerts fired.
- `features/chart/use-price-menu.ts`: right-click item and + button.
- `features/chart/chart-adapter.ts`, `live-chart.tsx`, `chart-theme.ts`: bar-change subscription, markers, price-pane size, wiring.
- `features/indicators/indicator-legend.tsx`: `Add alert` action.
- `features/alerts/`: `alert-prefill.ts`, `new-alert-dialog.tsx`, a prefill on the existing form, `useSymbolFires`, exports.
- `shared/ui/use-line-drag.ts` (moved from paper, now handles pointer cancel), `shared/api/use-instrument.ts` (moved from paper).
- `shared/live/live-client.ts`: the indicator update type carries `drawings`.
- `modules/user-alerts`: `GET /v1/alerts/fires` takes an optional `symbol`.

## Tests

- Web: `alert-lines.spec.tsx`, `alert-markers.spec.tsx` (new), `indicator-layer.spec.ts`, `indicator-legend.spec.tsx`, `live-chart.spec.tsx`.
- API: `user-alerts.controller.spec.ts`, `drizzle-fire.store.spec.ts`; Task 14's `divergence-builtin`, `chart-parity`, `live-indicators`, `live-subscriptions` specs.
- Command: `pnpm check:code`, exit 0.

```
Test Files  396 passed | 1 skipped (397)     Tests  2917 passed | 2 skipped (2919)
Test Files  34 passed (34)                   Tests  155 passed | 2 skipped (157)
jscpd: Found 0 clones
```

- A throwaway headless Edge run of the real chart library with a faked API (not committed): lines, labels, marker, drag, + button, right-click and prefill worked with no page errors.

## Review fixes

- A symbol or interval change no longer touches the removed chart.
- A drag of an alert line needs 4 px of movement (paper stop/target lines move on any distance); saves of one alert go in order; a drop or queued save on an alert that has since fired or paused saves nothing.
- The + button's click uses the price on its label.
- All chart wording is approved text: the drag handle is named by the alert's title, the dialog closes with `Close`.

## Versions installed

None.

## Deviations from the brief, and why

- The fires route gained `symbol`: the newest 200 of all symbols is not the newest 200 of this one.
- Fire markers cover every interval's fires for the symbol (owner decision). Each sits on the judged bar (`barTime`) when the alert's interval is none, the chart's or finer; otherwise on the fire time. Replay shows no fire after its last bar.
- Fire text shows when the pointer is on the marked bar, not only on the arrow.
- Alert lines are DOM lines with a handle on the price scale, as paper stops are, rather than library price lines, which cannot be dragged.
- A price alert opened from the chart starts on "crosses" (either direction): the clicked price can be on either side of the last one.
- The legend action is absent on Pine scripts and chained indicators, which an alert cannot name.
- Task 14: drawings come from a built-in hook; values are sent first and the redraw follows.

## Follow-ups

- A fire from a coarser-interval alert is marked by its fire time, so a once-per-bar-close one lands on the bar after the close.
- A drag is a full update: it re-arms the alert and restarts its expiry window.
- Not checked: dark theme, touch drag, a live stream.
- A fire made while the market is shut is marked on the last bar before it; on 1D a fire before the session's first trade lands on the previous day.
- The alert looks at the last 100 bars of confirmations; the chart draws every divergence in its range.
- The built-in's Pine source draws no lines.
- A bar usually redraws twice (on close and on the next bar); on a delayed feed running ahead of its delay the last bar may still read as forming.
- A divergence line starting before the returned range is dropped.
- Real-world check on the live site: drag, markers and divergence lines on a streaming symbol.
- README notes: the chart now depends on `alerts`; alerts plug into the chart through `features/alerts/index.ts`.

## Final review fixes

- A MACD divergence condition takes `macd.source` (default `close`; stored alerts need no migration). The legend action carries it, and the alert computes MACD on it. Parity is tested for the default and `hl2`.
- The divergence form shows the indicator's own `Source` setting, under the catalogue's name.
- The + button sits inside the price scale, below the other chart controls, and hides while the pointer is on one or where it would cover one.
- Paper stop/target lines drag as before; the 4 px threshold applies to alert lines only.
- A queued save re-reads the alert from the server's list and saves only while it is still active.
- An alert added from MACD Divergence starts with all four kinds ticked, as the chart draws them.
- Still open: divergence labels sit at the second turning point, not the confirmation bar; `price-range` alerts draw no lines; the alert computes MACD on 500 bars without a warm-up prefix; alert handles take no keys.
- Not checked in a browser: the + button next to an open paper order.

