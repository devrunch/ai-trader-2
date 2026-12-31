# PINE-COLORS result

## What changed
- `packages/contracts/src/indicator.ts`: strict `PLOT_COLOR_PATTERN`; optional `colors` on plot series and live updates; one colour per bar time.
- `apps/api/.../pine/pine-worker.ts`: reads `options.color` per point (invalid or missing → `null`).
- `apps/api/.../pine/pine-protocol.ts`, `pine-instance.ts`: colour rows beside value rows.
- `apps/api/.../indicators/application/ports/indicator-runtime.ts`: optional `IndicatorInstance.colors`.
- `apps/api/.../indicators/application/indicator.service.ts`: sends `colors` only for plots whose colour differs between bars.
- `apps/api/.../indicators/application/indicator-stream.ts`: live colours for those plots.
- `apps/api/.../live/application/live-indicators.ts`: forwards them and keeps the shared series current.
- `apps/api/.../domain/builtins/oscillators.ts`, `oscillators-extra.ts`: MACD and AO Pine sources colour their bars; values unchanged.
- `apps/web/.../chart/indicator-layer.ts`: paints script colours unless the user picked their own; keeps gaps transparent.
- `apps/web/src/shared/live/live-client.ts`: passes `colors` through.

## Tests
FR-IN-5, FR-IN-10, FR-IN-31.
- `pine-runtime.spec.ts` "per-bar plot colours": per bar, constant colour, `na`, live tick and new bar, forked MACD and AO.
- `live-indicators.spec.ts`: tick colours and late joiner.
- `indicator.spec.ts` (contracts): accepted and rejected colour strings, length mismatch.
- `indicator-layer.spec.ts` "script colours": paint, user colour and reset, live point, gaps.

Command: `pnpm check:code`
Exit 0. Tail of the passing run:

```
 Test Files  396 passed | 1 skipped (397)
     Tests  2964 passed | 2 skipped (2966)
```

The first `check:code` run exited 1 on one test in `chat.spec.tsx` (unrelated, timed out under load). It passed alone (14/14), and the second full run passed.

## Versions installed
None.

## Deviations from the brief, and why
- Colours reach the application through an optional `IndicatorInstance.colors`, so `PlotValues` and the native runtime stay unchanged. `SourcedInstance` needs no change: a Pine script can only be the parent in a chain.
- "Differs between bars" is judged over every computed bar (warm-up included) that has a value.
- The web's live line repaint at a gap now goes through the same tint and replay clip as a full repaint.

## Follow-ups
- A plot with one colour over the loaded history that first changes colour on a live tick keeps the series colour until reload.

## Manager review
- Fixed: colours were not shifted by a plot's `offset`, so an offset plot showed each bar's colour one bar off. `shiftByOffset` is now generic and shifts colours too. Test: "shifts per-bar colours with the values so each bar keeps its own colour on an offset plot" (RED, then GREEN; 493 indicator specs pass).
- Live colours are sent only for plots without an offset; on an offset plot a live bar takes the series colour until reload.
