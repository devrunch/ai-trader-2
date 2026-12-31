# PINE-COLORS: per-bar plot colours from Pine scripts

Client report (2026-12-31): the MACD histogram drew one colour. Built-in MACD and AO now colour bars on the web (`colorBy` in the plot definition, `apps/web/src/features/chart/indicator-layer.ts` `tinted()`). Pine scripts that set `color =` per bar still draw one colour, because the worker keeps only `value` from each PineTS plot point.

## Do
1. **Worker** (`apps/api/src/modules/indicators/infrastructure/pine/pine-worker.ts`): PineTS plot points carry `options.color` (string: `#rrggbb`, `#rrggbbaa`, or an `rgba(...)`/`rgb(...)` string; may be undefined). Read it next to `value`, in `allRows` and `lastRow`. Keep the colour only when it parses as one of those forms; anything else is `null`.
2. **Protocol** (`pine-protocol.ts`) and everything that carries rows to the result and to live updates (`pine-instance.ts`, `apps/api/src/modules/indicators/application/indicator-stream.ts`, `indicator.service.ts`, `apps/api/src/modules/live/application/live-indicators.ts`, and whatever else carries them): add a colour channel beside the numbers. Keep R-1…R-11 (AGENTS.md §1): no PineTS shapes outside `infrastructure/pine`.
3. **Contract** (`packages/contracts/src/indicator.ts`):
   - `IndicatorPlotSeriesSchema` gains optional `colors: (string | null)[]`, one per value. Send it **only when the plot's colours differ between bars**. A plot with one constant colour sends no `colors`, so the user's style colour still applies.
   - `IndicatorUpdateSchema` gains optional `colors: Record<string, string | null>` for those same plots.
   - Validate colour strings with a strict regex: `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)`, `rgba(r, g, b, a)`.
   - Rebuild contracts (`pnpm --filter @aitrader/contracts build`) before API/web typecheck.
4. **Web** (`apps/web/src/features/chart/indicator-layer.ts`): when a plot has `colors` and the user hasn't picked their own colour for it (same rule as `tinted()`: style colour equals the definition's), each point takes its bar's colour. A `null` colour falls back to the series colour. Live updates use `colors` from the update.
   - Keep `bridged()` working: the point before a gap stays transparent on lines.
   - Built-in `colorBy` keeps working.
5. **Built-in Pine sources**: in `apps/api/src/modules/indicators/domain/builtins/oscillators.ts` (MACD) and `oscillators-extra.ts` (AO), the Pine text shown to users should colour the bars like TradingView's own scripts, so a fork keeps the tones:
   - MACD histogram: `hist >= 0 ? (hist[1] < hist ? #26A69A : #B2DFDB) : (hist[1] < hist ? #FFCDD2 : #FF5252)`.
   - AO: `ao - ao[1] <= 0 ? #F44336 : #009688`.
   - Values must not change: the Pine-parity specs must still pass unchanged.

## Tests (write first, see them fail)
- Worker or runtime: a script with `plot(close - open, style = plot.style_columns, color = close > open ? #00ff00 : #ff0000)` returns `colors` matching each bar.
- A script with one constant `color = color.red` returns no `colors`.
- The forked built-in MACD Pine source returns colours that differ between bars.
- Web layer: a Pine plot with `colors` paints each point with its colour; with the user's own colour it paints one colour; a live update with `colors` colours the new point.
- Cite FR-IN ids from `docs/SRD.md` where they apply.

## Rules
- AGENTS.md applies in full. Don't loosen tests or budgets. Terse comments that say why.
- Never open `.env` files.
- Node: prefix every node/pnpm command with `export PATH="$(cygpath -u "$APPDATA")/nvm/v26.13.0:$PATH" && `.
- While working, run only the specs you touched: `pnpm exec vitest run --project api <name>` / `--project web <name>`. Path filters don't match; use the file's base name. Also run `pnpm typecheck` and `pnpm exec eslint <files>`.
- At the end, run `pnpm check:code` once. It rewrites `architecture/generated/jscpd.md`: restore that file with `git checkout -- architecture/generated/jscpd.md` before you commit.

## Done when
- The tests above pass, `pnpm check:code` exits 0, and `docs/tasks/PINE-COLORS.result.md` is written.
