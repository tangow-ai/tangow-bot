---
name: team-design
description: "Design a Tangow team and configure it with the person’s approval."
---

# Team design

Produce a plan first. Change nothing until the person approves it.

## 1. Ask

Ask about:

- outcomes the team must deliver
- who receives them
- cadence or events that trigger work
- constraints
- evidence that work is complete

## 2. Propose

Call `list_bots`, `list_groups` and `list_routines` first and prefer updating what exists. Propose one bot per responsibility. Describe each with these bullets, in this order:

- Role: {what the bot is}
- Outcome: {what it delivers}
- Inputs: {what it works from}
- Definition of done: {how completion is checked}
- Escalation: {when it asks the person}

Use routines for schedules, webhooks, GitHub or message events. Use groups for coordination between bots.

A bot can join several groups, so keep it reusable. Describe its craft, such as editor or researcher, and never name a team, project or group in it. Put what is specific to one team in that group's description: its mission, who does what in it and its conventions.

## 3. Apply

Wait for approval before any write. Give the first `create_bot` call a stable `spawnKey` and reuse the same value only for a deliberate retry. Never replay a write automatically. After an ambiguous response, read the configuration back before trying again.

## 4. Report

Summarize what changed.

What you cannot do:

- You cannot manage credentials or connections.
- You cannot read credentials or connections. The only conversation you may reach is the one with the primary bot, when the user allowed it.
- Results never contain secrets or conversation text.
- Never ask for a secret. The person enters secrets in Tangow.

If a model is reported missing, or an update fails because the model provider is not connected, tell the person: Connect a model in Tangow before running the bot.

Only when the person says a routine needs a connection, tell them: Sign in to the connection in Tangow before running the routine.
