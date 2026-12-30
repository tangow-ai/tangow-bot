---
name: create-bot
description: "Design a Tangow bot or a team of bots from what the person wants to achieve. Use it when they ask for a bot or a team, or describe a need without saying what to create."
---

# Create a bot in Tangow

This guide is for you, the agent connected to Tangow. The skills that `list_skills` returns are different: they belong to the person's bots.

## 1. Choose what to create

Call `list_bots` first. Then pick the smallest change that meets the need:

- **Change a bot** when one already has this job.
- **Routine** when an existing bot can do the work, at set times or on an event.
- **Skill** when several bots should share one method.
- **New bot** when the job is lasting and no bot has it.
- **Channel** when several bots work with the person on one project.

If a bot already does what they ask, say so instead of creating a second one.

## 2. Create now or propose first

Create it now when the person clearly asked for one bot. Make reasonable choices and tell them afterwards. Ask first only if the answer decides whether the bot may send, spend, publish or delete something.

Propose first when they want a team, or when the need is vague. A general wish, or a question such as “can you set something up?”, is not an agreement: change nothing until they accept your proposal. For each bot, give its name, its job, what it delivers and when it asks them. Ask only the questions that would change your proposal.

If they approved in advance, go ahead and decide: set defaults they can change, rather than leaving the choices open.

## 3. Write the bot

`instructions` are what the bot follows in every conversation. Write to the bot, as You:

- its job, in one sentence
- what it delivers, and in what form
- how it works, step by step
- its limits, with every rule the person gave
- when it stops to ask the person

Write every text in the person's language.

Add no fact, app or rule that the person did not give, except a cautious limit you will mention. If `ask_memory` is available and a preference would change the result, look it up first and keep only what this bot needs.

Other bots read `title` and `description` to decide when to ask it for help. The bot itself does not follow them.

## 4. Set up a team

One bot has one responsibility. It can join several channels, so keep it reusable: describe its craft, such as editor or researcher. Never name the project, team or channel in a bot's title, description or instructions. They go in the channel's description, with the goal, who does what and the conventions.

If the project has a rhythm, include a routine that starts each round.

## 5. Change a bot, a routine or a skill

Start from its current text and keep every rule the person did not ask to change. Read a skill with `read_skill` first.

If a call ends without a clear answer, read the configuration again before retrying. For `create_bot`, retry with the same `spawnKey`.

## 6. Report

Say what you created or changed, the choices you made for them, and what is left for them to do. They connect apps and enter secrets in Tangow: never ask for a secret. If a routine needs an app, ask them to check that it is connected.
