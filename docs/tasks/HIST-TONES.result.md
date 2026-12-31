# HIST-TONES result

Owner: "use what TV does" for the histogram colour settings (2026-12-31).

## What changed
- `apps/web/src/features/indicators/style.ts`: `tones` on a plot style; TradingView's defaults (MACD `#26a69a #b2dfdb #ffcdd2 #ff5252`, AO `#009688 #f44336`) and labels (Above Grow, Above Fall, Below Grow, Below Fall; Grow, Fall).
- `apps/web/src/features/indicators/style-tab.tsx`: a per-bar coloured histogram shows one labelled colour box per tone instead of the single colour list.
- `apps/web/src/features/chart/indicator-layer.ts`: bars paint the style's tones; the single-colour fallback stays for Pine plots only.
- `apps/web/src/app/theme.css`: dropped the `--ind-hist-*` tokens, now unused.
- Also on this branch: SEARCH-GLUED (see `SEARCH-GLUED.result.md`).

## Tests
`pnpm exec vitest run --project web indicator-layer.spec style.spec style-tab.spec indicator-legend.spec`: 48 passed. New or changed (RED first): starts MACD and AO histograms with TradingView's tones and keeps tones a user saved; shows Above Grow, Above Fall, Below Grow and Below Fall pickers instead of one colour, and saves the one changed; paints the tones the user picked, keeping the rest at their defaults; MACD and AO colour tests now expect TradingView's hex values.

## Versions installed
None.

## Deviations from the brief, and why
- AO now uses TradingView's AO colours (`#009688` / `#f44336`), not the MACD ones.

## Judgment calls
- Tone defaults are hex in `style.ts` (like `CUSTOM_COLOR`), because the colour boxes edit hex and TradingView uses the same values in both themes.
- A histogram colour saved before this change no longer applies; tones decide the bars.

## Follow-ups
- The legend swatch for the histogram still shows the plot's single colour.
