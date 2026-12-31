# MACD-COLORS: histogram bars coloured by sign and direction

Client report (2026-12-31): the MACD histogram is green whether the market is selling or buying; other software colours it.

## Do
- MACD histogram: TradingView's four tones. Above zero: strong green when rising, faded green when falling. Below zero: faded red when rising, strong red when falling. First bar, or the first after a gap, counts as not rising.
- AO: green when it rose from the bar before, red otherwise (first bar green), as TradingView does.
- Colours are theme tokens in `apps/web/src/app/theme.css`.
- Live updates colour the new bar from the bar before it.
- A user who picks their own histogram colour gets that one colour; resetting brings the tones back.

## Done when
- Layer specs cover both colourings, gaps, the user's own colour and live updates.
- `pnpm check:code` exits 0.
