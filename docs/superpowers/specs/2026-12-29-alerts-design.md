# Alerts: a featured tab, MACD divergence, live delivery

Date: 2026-12-29. Owner-approved in conversation. Items marked *(my call)* were decided by Claude and are open to the owner's correction.

## Intent

A client asked for alerts, and specifically for **MACD divergence** both as a chart indicator and as an alert. The owner wants alerts to be a first-class, featured part of the product with "every feature" a trader expects from TradingView-style alert managers, delivered instantly while the app is open.

## Architecture rule (owner)

Alerts are **their own module**. The assistant is a separate module that *uses* alerts (and any other module) through its public `application/index.ts`; alerts never depend on the assistant. Today user alerts are assistant tasks (`agent_tasks`, `mode = 'notify'`); they move out.

## Goals

1. An **Alerts** page at `/alerts`, in the top bar right after Terminal, with a badge counting fired-and-unread alerts.
2. Conditions: everything that exists today plus the new ones below, including MACD divergence.
3. Per-alert options: frequency, expiry, a personal note, delivery channels; edit, copy, pause, resume, delete.
4. A log of every fire.
5. Instant delivery over the app's existing socket.io connection: toast, optional sound, bell badge, and a browser notification when the tab is open but hidden.
6. On the chart: a MACD Divergence indicator that draws lines between pivots on both the price and MACD panes; draggable price-alert lines; an "Add alert" action on indicator legends; markers on candles where an alert fired.
7. The assistant can create, list, edit and remove every kind of alert through the alerts module.

## Non-goals

- Firebase Cloud Messaging / push with the app closed: phase 3, after everything else.
- SMS, Telegram, WhatsApp delivery.
- Alerts on Pine (custom) indicators: built-ins only.
- Real-broker actions from an alert. Alerts notify; they never place orders.

## Anti-goals (a failure even if it works)

- **A divergence alert that fires and then the divergence disappears.** Only confirmed pivots count (see the algorithm). The chart and the alert must never disagree.
- Any number (indicator value, pivot, divergence) produced by a model. All of it is computed server-side from stored bars.
- Alerts code inside, or depending on, the agent module.
- One indicator computation per alert per minute. Alerts on the same symbol and interval share one computation.

## Phases (owner: A → B → C)

| Phase | Ships |
|---|---|
| 1 (A) | Alerts module, table, API, evaluator, all conditions incl. divergence, fire log, socket delivery (toast, sound, badge, browser notification), email option, Alerts page and nav, migration of existing alerts |
| 2 (B) | Indicator drawings in the contract, MACD Divergence built-in, chart rendering in both panes, draggable price-alert lines, legend "Add alert", fire markers |
| 3 (C) | Assistant tools on the alerts module for every condition; then FCM |

Each phase is deployable alone.

## Conditions

Existing (keep behaviour): price crosses a level; an indicator plot crosses a value; news; calendar event.

New:

| Condition | Parameters |
|---|---|
| Price crosses up / crosses down / crosses (either) | level |
| Price enters / exits range | low, high |
| Price moves by % | percent (signed or either way), within N minutes |
| Indicator plot crosses value (up/down/either) | indicator id, inputs, plot, value |
| Indicator plot crosses another plot of the same indicator | e.g. MACD line vs signal |
| Price crosses an indicator plot | e.g. close crosses EMA(20) |
| MACD divergence | kinds: any of regular bullish, regular bearish, hidden bullish, hidden bearish; MACD inputs (fast 12, slow 26, signal 9, EMA/SMA as the existing MACD built-in); oscillator: MACD line or histogram *(my call: default MACD line)*; pivot left/right (default 5/5); bars between pivots min 5, max 60 |

Every condition is on one symbol and, where it uses candles, one interval.

## MACD divergence algorithm (server-side, shared by chart and alert)

A pure function in the indicators module's `domain/` (exported through its `application/index.ts`), on closed bars only:

1. Compute the oscillator (MACD line or histogram) with the existing MACD built-in maths.
2. Find **pivots on the oscillator**: a pivot low at bar `i` when `osc[i]` is the lowest of `osc[i-L .. i+R]`; pivot high likewise. A pivot at `i` is known only after bar `i+R` closes (confirmation bar).
3. For each new pivot low, compare with the previous pivot low that is 5–60 bars earlier:
   - Regular bullish: oscillator higher low, price (bar low) lower low.
   - Hidden bullish: oscillator lower low, price higher low.
4. Pivot highs, mirrored with bar highs: regular bearish (osc lower high, price higher high), hidden bearish (osc higher high, price lower high).
5. Output per divergence: kind, the two pivot bar times, price values and oscillator values at both, confirmation bar time.

This matches TradingView's built-in divergence logic (pivots on the oscillator, lookback 5/5, range 5–60) so the client's expectations carry over. A divergence fires at the close of its confirmation bar, `R` bars after the pivot; this lag is inherent and must be stated in the UI help text.

## Per-alert options

- **Frequency:** once (then the alert becomes `fired`); once per bar; once per bar close; every time (each new crossing edge or each new divergence). Divergence alerts offer once and every time only (they are always bar-close).
- **Expiry:** 1 day, 7 days, 30 days, 90 days, 1 year *(my call: max 1 year, no "never")*.
- **Note:** free text, up to 300 chars, shown in the notification.
- **Channels:** in-app (always), sound (default on), email (default off). Browser notification follows a page-level permission, not a per-alert switch.
- Limits *(my call)*: 200 active alerts per user; edits allowed while active.

States: active, paused, fired (for "once"), expired, deleted (soft, for the log).

## Alert engine (owner: fastest delivery, a separate module inside the API process)

- **In the API process, as its own module (owner).** No new service or container. The `user-alerts` module holds the evaluator, the page's API and the fire log; it depends on no other module's internals (R-5). The API already receives `md:bars:*` for chart sockets and already holds the users' sockets, so a fire reaches the browser without another hop. One instance evaluates at a time, using the existing leader-lock pattern, so a second API instance cannot double-fire.
- **Kept separable.** The module must not rely on running inside the API, so that it can later get its own entry point the way `market-data.main.ts` works, without rewriting logic. The minute path logs how long each run takes and the event-loop lag. *(My call:)* a run longer than 20 seconds, or event-loop lag above 100 ms, is the signal to split it into its own process. Both thresholds are config values.
- **One logic for every market (owner).** The engine has no market- or vendor-specific code. Price-level conditions (crosses, above/below, enters/exits a channel) on any symbol use the **tick path**. The engine leases the symbol in `md:subs`, as a chart does, and listens on `md:bars:*`. Whatever feed serves that symbol delivers the updates at that feed's own speed. Every forming-bar update carries the high and low, so a spike through a level and back between updates still fires. Target: a fire within 2 seconds of an update reaching our feed. When a feed is upgraded (for example, US from delayed to real-time), alerts get faster with no change to alert code.
- **Minute path** for conditions that change only when a candle updates: indicator conditions, divergence, % moves. Plus price alerts over the cap (below).
- **Per-user cap (owner): 10 symbols.** Each user can have price alerts on up to 10 distinct symbols on the tick path; any number of alerts on those 10 symbols. The engine leases the union of all users' tick-path symbols, so a symbol watched by many users uses one lease. The cap is a config value, not a constant in code.
- **Over the cap** *(my call)*: price alerts on an 11th symbol are not refused. They run on the minute path and check every 1-minute candle's high and low since the last check. When the user frees one of their 10 symbols, the oldest waiting symbol moves to the tick path. The alert list shows which path an alert is on; that wording goes to the owner first.
- **Feed refuses a symbol:** a feed can still refuse a lease (Kite's hard limit is 9,000 symbols per API key, shared with charts). The symbol's price alerts then run on the minute path in the same way, and the engine retries the lease when the feed has room. No alert is lost.
- **Changes:** create, edit, pause and delete update the evaluator's in-memory set directly, and a Redis channel tells the other API instances. A full reload every minute is the safety net.
- **Restart or feed gap:** on start, and after a gap in the feed, the engine replays the 1-minute candles since each alert's last check. A crossing during the downtime still fires once, late, and its log row says it was caught up.
- **Health:** `/ready` names the alert evaluator when its last run is stale. The Alerts page then shows that alerts are delayed. Other features are unaffected; a failing evaluator run never throws into the API's request handling.

## Evaluation

- Minute path: a job every minute (existing `JobScheduler`) inside the module. It groups active alerts by (symbol, interval), reads bars once per group, computes each distinct indicator spec once per group, then evaluates every alert in the group.
- Crossing conditions fire on the edge (false → true), as today.
- Which bar is judged *(my call, TradingView's convention, which the client knows)*: "once", "once per bar" and "every time" judge the **forming** bar, so they can fire on a cross that is gone by the close; the alert form's help text says so. "Once per bar close" and divergence look only at the last **closed** bar of the alert's interval. Each (alert, bar) pair fires at most once for the per-bar frequencies.
- Price conditions on the tick path use each forming-bar update's high and low. On the minute path they use the high and low of each 1-minute candle since the last check.
- Idempotency: the fire log has a unique key on (alert id, fire key), where the fire key is the bar time for bar-based alerts and the crossing's bar/minute for others, so a job that runs twice cannot fire twice.
- Missing or stale data: the alert is not evaluated that minute and shows "waiting for data" in the list; it never fires on a gap. A failing indicator computation records the error on the alert and does not stop other groups.

## Delivery

1. A fire writes the log row and an in-app notification (existing notifications module, new kind `alert`, link to the symbol and bar).
2. It publishes the notification to the user's socket room. The publisher must work even when the process that fired is not the one holding the user's socket (*my call:* Redis pub/sub channel the live gateway subscribes to). Sockets join a per-user room on connect; the gateway already knows the user id.
3. The client on receipt: shows a toast, plays a sound if the alert asked for it, refreshes the bell and Alerts badge, and if `document.hidden` and permission was granted, shows a browser notification. The bell keeps its 30-second poll as the fallback when the socket is down.
4. Email when the alert asked for it, through the existing mailer.

## Alerts page

```
Alerts  [3]
┌ New alert ─────────────────────────────────────────────────┐
│ [NSE:RELIANCE ▾] [MACD divergence ▾] [Bullish, regular ▾] [15m ▾]
│ Fires: [Once per bar close ▾]  Expires: [30 days ▾]  Note: [_____]
│ Notify: ☑ in app + sound  ☐ email                    [Create]
└────────────────────────────────────────────────────────────┘
[Active 12] [Paused 2] [Fired 5] [Expired]   search…  [Pause all]
 RELIANCE 15m  MACD bullish divergence   active   edit copy pause delete open
──────────────────── Log ───────────────────────────────────
 29 Dec 11:45  RELIANCE 15m bullish divergence, MACD −2.1   open chart
```

- Status tabs with counts, search by symbol or text, filter by condition type, bulk pause/resume/delete.
- The log lists fires newest first, times in IST, with the value at the fire and a link that opens the terminal at that symbol, interval and bar.
- The terminal keeps a compact alerts widget built from the same components.
- Wording in this sketch was approved by the owner in conversation.

## Chart (phase 2)

- **Contract:** `IndicatorResult` gains optional `drawings`: line segments with `from {time, value}`, `to {time, value}`, `pane: 'price' | 'self'`, `tone: 'bull' | 'bear'`, `label`. Live indicator updates append new drawings when a bar closes.
- **MACD Divergence built-in:** plots MACD, signal and histogram like MACD, plus divergence segments on both panes and a small label at the confirmation bar.
- **Price-alert lines:** horizontal line per active price alert on the chart's symbol; dragging it edits the level.
- **Legend action:** each indicator legend has "Add alert", opening the new-alert form prefilled with that indicator and its inputs.
- **Fire markers:** a marker on each candle where an alert on this symbol and interval fired.

## Assistant (phase 3)

The agent module's alert tools (`createAlert`, list, edit, remove) call the alerts module's application API and accept every condition. Assistant *watches* that run an assistant turn stay agent tasks; they are the assistant's feature, not alerts.

## Migration

Existing `agent_tasks` rows with `mode = 'notify'` and trigger kind price, indicator, news or event are copied into the alerts table with equivalent conditions, frequency (`repeat` → every time, else once) and expiry; the source rows are marked cancelled. The migration is idempotent (keyed by the source task id).

`move` and `screen` watches (many symbols, a universe or a screen) stay in the agent module for now *(my call)*: they are not single-symbol alerts, and moving them means multi-symbol alerts, which is out of scope. Follow-up: they belong with the screener module, not the assistant.

## Constraints

- AGENTS.md layering (R-1…R-12), Zod at the edges, timeouts and `@aitrader/resilience` for outbound calls, one test per failure mode, coverage floors.
- Numbers from the server; paper only; no broker access.
- The existing `apps/api/src/modules/alerts` holds the admin ops email check. The new module needs a distinct name *(my call: `user-alerts`)*.
- Shared files (`package.json`, lockfile, `apps/api/drizzle/**`, contracts) change as part of this work; next migration number is 0049.
- Times shown in IST.

## Left to the builder

Table shapes, API routes, component structure, how the evaluator batches reads, the Redis channel name, test layout, and the exact help text (keep it plain; new wording beyond the sketch goes past the owner first).
