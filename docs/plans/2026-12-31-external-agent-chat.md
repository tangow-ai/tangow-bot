# Let an external agent talk to the primary bot

An external agent (Claude Code, Codex, a voice assistant) connected over MCP can send a message to the person's primary bot, wait for the reply and stop what it asked for. Today it can only read memory and configure a space.

Line numbers move: find the code by name. Earlier code for these tools is in git at `510e19bd9` (`apps/api/src/mcp/conversation.ts`). Reuse what still fits, but this document wins where they differ.

## Decided

- Primary bot only. No other bot, no channel, no manual routine, no attachment, no bot parameter on the tools.
- The person's "always allow" rules apply to these runs, as in the app.
- One PR. No deployment as part of it.

## Permission

- New scope `tangow:chat`, a third switch on the consent page, off by default, independent of the space choice.
- A data migration, dated after every existing one, adds the scope to the OAuth resource and to registered clients. It grants nothing: an agent must reconnect. Check first how the OAuth provider reseeds stored scopes at boot.
- English copy, translated in every locale the app ships:
  - Label: `Talk to your primary bot`
  - Detail: `It acts with your apps and bots, in all your spaces. What you always allow happens without asking.`
  - French, approved word for word: `Parler à votre bot principal` / `Il agit avec vos apps et vos bots, dans tous vos espaces. Ce que vous autorisez toujours se fait sans demander.`
- Order everywhere: memory, chat, configure. Same label in Settings → External agents (list and detail) on web, desktop and Expo.

## Tools

- `send_message({ text, requestId })` → starts a run, returns the same shape as `wait_for_reply`.
- `wait_for_reply({ runId })` → waits 45 s at most.
- `stop_work({ runId })` → stops that run and what it delegated, nothing else.

```ts
{
  runId: string,
  state: "working" | "waiting" | "done" | "failed" | "stopped",
  messages: { text: string, at: string }[],
  pending?: { kind, text, answerWith: "send_message" | "tangow_app" }
}
```

- An approval's `pending.text` is generic: no recipient, subject or body. `answerWith` is `tangow_app`. The agent may use `send_message` only for a simple question from its root run while that bot is still primary. Questions on a former primary bot require `tangow_app`.
- `messages` holds the visible replies to this agent's requests, delegated bots' final replies included. Never the person's exchanges, reasoning, tool calls or bot-to-bot messages. Filter by `runId` and `toPerson`. Redact known secrets as `apps/api/src/mcp/memory.ts` does.
- `read_messages` (memory scope) returns `from: "agent"` and the agent's name for these messages.

## Storage

`user.message` with `source: "channel"` and the optional `agent: { name }`. No new enum value, so older clients still read it. An answer to a bot's question from the agent is stored the same way, never as `source: "card"`, which counts as the person.

## Run

- New trigger `external_agent`. `readsWakes` true, `runStartedByUser` false, `remember` refused.
- Chat runs, delegates and continuations cannot create or change bots or routines. The agent must use the separate `tangow:configure` tools.
- Hide and refuse `report_issue` throughout the request. It sends model-written text to the operator’s tracker without an approval card.
- Separate from the person's conversation: excluded by `conversationRunFilter`. If the person writes meanwhile, their message starts its own run with their full rights.
- If a run is active in that conversation, the agent gets `busy` and nothing is written. Decide this under the conversation lock.
- Idempotency key `mcp:<grantId>:<requestId>`. Same id and same text returns the same run; same id and other text is refused.
- Every `runId` must belong to the calling grant, checked on the server at each call and while waiting (revocation ends the wait). Track delegation by `exchangeId`. Do not reuse `stopThreadRuns`.
- When `stop_work` cancels active work or an outstanding return, it marks the root in the same transaction. Lock threads in ID order before the root. Bot deliveries, helpers and continuations check the root before creating work. A late reply can be recorded without waking the bot. Another owner's run stays independent.
- A marked request stays `stopped`. Once work and pending returns finish, use the latest non-helper run in the root thread for the outcome. A later successful reply there can recover from a failure.
- `@Skill` in the agent's text activates nothing, as for wakes.
- A sensitive action with no matching rule always shows an approval card, even when automatic review would let it pass (`askWithoutRule` may serve). Delegated `bot_message` runs follow the same rule.
- `follow_up` runs started from it must not inherit the person's role.
- It never answers approval cards and never touches drafts or computer takeover.
- No end-of-run notification. Unread, Activity and approval cards behave as usual.
- A pending approval card from such a run must not lock the person out of their own conversation.

## What the model reads

```text
user       Remind me about the project review.
assistant  Noted.
user       <external_agent_message from="Claude Code">
Find a slot on Friday.
</external_agent_message>
assistant  Friday at 10.
```

- No label means the person. One system line says the block comes from connected software, and is neither the person's words nor their consent.
- Name and text are escaped, following `renderBotMessageBlock`. One renderer for the run's task, history, answers to questions and reply quotes. Compaction must not label it `user:`.
- Never attributed to the person: inference, memory, night review, search, follow-up runs.

## Display (approved design)

- On the person's side, in the person's bubble (`UserBubble`), with `via {name}` under it in `text-meta text-muted-foreground`, aligned to the end with a 12 px inset. No avatar, no initials.
- Consecutive messages from the same agent show `via` once, under the last.
- A message longer than 5 displayed lines folds behind the existing fade with `Show more` / `Show less` (`UserText` in `block-views.tsx`, 20 lines for the person). Measure the rendered height: a long paragraph without line breaks folds too. The person's own threshold does not change.
- Expo renders the same thing. It has no such fold yet: add it for agent messages.
- Answer the agent’s questions on their cards. The composer sends the person’s own message, including during a delegate or follow-up run.
- No edit and no rewind on these messages, in the UI or on the server.
- Update `docs/design-system/thread.md`: the dark fill is the person's, or an agent's they connected, always with `via`.

## Known limits

- The bot can repeat to the agent anything it reads, even without the memory scope.
- The agent picks its own name: `via Claude Code` does not prove identity.
- The bot's computer and browser never ask, as today. A bot can therefore still write a skill file from its computer during such a run, as it can in webhook runs: the refusal covers its tools, not its files.
- Older apps show the message without `via`.

## Tests

Failing first: isolation from the person's run, `busy`, replay, grant ownership, revocation while waiting, no memory credited to the person, the label at each place a model reads it, a forged closing tag, approval without a rule, scope migration.
