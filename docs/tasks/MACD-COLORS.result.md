# MACD-COLORS result

## What changed
- `packages/contracts/src/indicator.ts`: optional plot field `colorBy` (`signAndSlope` | `slope`).
- `apps/api/src/modules/indicators/domain/builtins/oscillators.ts`: MACD histogram uses `signAndSlope`.
- `apps/api/src/modules/indicators/domain/builtins/oscillators-extra.ts`: AO uses `slope`.
- `apps/web/src/app/theme.css`: `--ind-hist-up`, `--ind-hist-up-faded`, `--ind-hist-down`, `--ind-hist-down-faded` (TradingView's #26a69a, #b2dfdb, #ff5252, #ffcdd2).
- `apps/web/src/features/chart/indicator-layer.ts`: per-bar colours on initial paint, result change, replay clip, restyle and live updates.

## Tests
`pnpm exec vitest run --project web indicator-layer.spec`: 21 passed (4 new):
- colours a MACD histogram by its sign and whether it rose, starting again after a gap
- colours an Awesome Oscillator green when it rose and red when it did not
- draws the histogram in one colour once the user picks a colour of their own, and colours it again when they reset
- colours a live histogram point from the point before it, also when the newest bar is replaced

`pnpm exec vitest run --project api indicators`: 485 passed, 1 skipped. `pnpm typecheck` exit 0.

## Versions installed
None.

## Deviations from the brief, and why
None.

## Judgment calls
- Colouring is client-side display only: it reads the server's values and does not compute any number.
- Same four colours in light and dark themes, as on TradingView; the faded tones read on both backgrounds.
- AO included: it had the same single-colour problem.

## Follow-ups
- The style dialog's histogram swatch still shows one colour (teal / green) while the bars show four tones.
- The built-in MACD and AO Pine source (shown to users to fork) has no `color =` expression, so a fork draws one colour.
- Pasted Pine scripts with per-bar `color =` on a histogram still draw one colour.
