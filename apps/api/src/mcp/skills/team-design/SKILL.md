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

Call `list_bots`, `list_channels`, `list_routines` and `list_skills` first and prefer updating what exists. Propose one bot per responsibility. Describe each with these bullets, in this order:

- Role: {what the bot is}
- Outcome: {what it delivers}
- Inputs: {what it works from}
- Definition of done: {how completion is checked}
- Escalation: {when it asks the person}

Use routines for schedules, webhooks, or GitHub events. Use channels for coordination between bots.

A bot follows its instructions. Other bots read its title and description to decide when to ask it for help.

A bot can join several channels, so keep it reusable. Describe its craft, such as editor or researcher, and never name a team, project or channel in it. Put what is specific to one team in that channel's description: its mission, who does what in it and its conventions.

## 3. Apply

Wait for approval before any write. Use `create_bot`, `create_channel`, `create_routine` and `create_skill` for new items. Use `update_bot`, `update_channel`, `update_routine` and `update_skill` for existing ones. Read the body with `read_skill` before editing a skill.

Give the first `create_bot` call a stable `spawnKey` and reuse the same value only for a deliberate retry. Never replay a write automatically. After an ambiguous response, read the configuration back before trying again.

## 4. Report

Summarize what changed.

Never ask for a secret. The person enters secrets and connects apps in Tangow. If a routine needs a connection, ask them to sign in there before turning it on.
