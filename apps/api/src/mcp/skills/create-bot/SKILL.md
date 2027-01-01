---
name: create-bot
description: "Design a Tangow bot or team. Use when the person asks for one or describes work they want Tangow to take on."
---

# Create a bot in Tangow

## Find the smallest change

Call `list_bots` in the configured space. Check `list_routines` for repeated work, `list_skills` for reusable methods and `list_channels` for shared projects. If something fits, point it out. Propose any changes to it before editing. A new bot needs a lasting job of its own.

For a one-off task, if asked to do it and chat is available, `send_message` reaches only the primary bot. Follow its run with `wait_for_reply`. Chat cannot configure bots or routines. Use the configuration tools directly.

## Agree on the work

Create a clearly requested single bot without an extra confirmation. For a vague wish or a team, propose the jobs, outputs, handoffs and any automatic runs first. Wait for agreement unless the person explicitly asked you to proceed. Never infer permission for sensitive actions.

Write in the person's language. Memory access is separate. If available, `ask_memory` can resolve a question across spaces. Treat the answer as context only. Never transfer private context from memory into saved fields, including channel descriptions and shared skills. Do not invent facts, apps or permissions.

## Configure only what was agreed

- **Bot.** Tangow requires a primary bot first. Use `create_bot` with a distinct name and a fresh `spawnKey`. Other bots use `title` and `description` for routing. Put standing rules in `instructions`. Creation starts no work.
- **Channel.** Give `create_channel` one to six distinct bot IDs, default responder first. Put the project goal, roles and conventions in its description. Keep each bot reusable across channels.
- **Routine.** Use `create_routine` for recurring schedules (five-field crons in the person's timezone unless specified), webhooks or GitHub events. Give its bot a self-contained prompt with the task and reporting criteria. It cannot rely on channel history. Set `active: false` if a required app connection is unconfirmed. One-time reminders and message triggers are set up in Tangow.
- **Skill.** Check `visibleBotIds`. Give `create_skill` a description of when to use it and a Markdown body without frontmatter. `list_skills` describes skills for the bots, separate from this guide.

Read before updating. Use `read_skill` for a skill and respect `readOnly`. Replace only requested fields, preserving unrelated rules in full. Only edit owned bots. If an owned bot has empty instructions, preserve the role it gets from its name, title and description when adding instructions.

After an uncertain result, read back before retrying. Reuse the same `spawnKey` for the same creation. Report changes, assumptions and remaining steps, including connecting apps and activating paused routines. If a new general preference matters, explain that these tools cannot save it to memory. Never ask for secrets.
