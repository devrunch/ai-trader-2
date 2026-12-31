# SMART-SEARCH: search the way traders type, for every underlying

Owner ask (2026-12-31): "add good searching ... automatically for all".

## Do
- Options: "nifty 25000 ce", "nifty 25000 call", "reliance 1320 put", "nifty ce"; a bare strike on a retry ("nifty 25000") gives both sides.
- Months: "nifty dec fut", "nifty jan", "nifty jan 2027 fut", full month names.
- Glued words: "nifty50", "niftyfut", "nifty25000ce".
- Half-typed last word on a retry: "nifty fu".
- Continuous futures (1!, 2!) listed right after their underlying in every search.
- Works from the data for every underlying; nothing per symbol.

## Done when
- Specs cover each case above; earlier search specs unchanged; `pnpm check:code` exits 0.
