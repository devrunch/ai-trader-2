# ALERTS-3: the assistant manages alerts from chat

Branch `task/ALERTS3-assistant`. Not pushed or merged. **One new visible string needs the owner's approval:** `Delete the alert “{title}”`.

## What changed

- `agent/application/power-tools.ts`: `listAlerts`, `editAlert`, `pauseAlert`, `resumeAlert`, `deleteAlert`, through `UserAlerts`; `createAlert` description trimmed.
- `agent/application/action-cards.ts`: a `delete-alert` card; the alert is deleted only when the user applies it, and an edited copy from the client is ignored.
- `agent/application/tool-groups.ts`: the five tools are in `execution`.
- `agent/agent.module.ts`: wires the tools and the card's delete to `UserAlerts`.
- `agent/prompts/system.md`: names the new tools and the delete rule.
- `packages/contracts/src/agent.ts`: `delete-alert` in `AgentActionSchema` (not in what `proposeChartAction` accepts).
- `web/features/chat/action-card.tsx`: the card's label; refreshes the alerts list on apply.
- `web/features/chat/message-parts.tsx`: shows the card for `deleteAlert`; the other alert tools read as `alerts` in the data trail.
- `web/features/alerts/index.ts`: exports `ALERTS_KEY`.

## Tests

- `power-tools.spec.ts`: `lists the user's alerts with their state and path`, `edits an alert's level and keeps what was not changed`, `pauses and resumes an alert`, `asks before deleting an alert`, `deletes an alert once the user approves, ignoring an edited id`, `refuses to touch another user's alert`.
- `tool-groups.spec.ts`: `loads the alert tools with execution`.
- `chat-indicator-cards.spec.tsx`: `asks before an alert is deleted: a card that applies on the user's click`.
- `tool-tokens.spec.ts` now counts the new tools; budget unchanged.
- `pnpm check:code`: exit 0. Unit 396 files passed, 2934 tests (2 skipped); integration 34 files, 155 tests (2 skipped).

## Versions installed

None.

## Deviations from the brief

- Deleting uses the existing confirm card (owner decision), so the brief's `deletes an alert` test covers propose then apply. A "yes" typed in chat does not delete; the user presses `Apply`.
- The tool guide is `prompts/system.md`.

## Follow-ups

- An admin-saved system prompt overrides `system.md`, so it will not mention the new tools until updated (the tool descriptions still do).
- Edit, pause and resume need no approval, including in background wake-ups that read headlines.
- `listAlerts` returns every alert, with no filter; 200 active plus old ones is a large result.
