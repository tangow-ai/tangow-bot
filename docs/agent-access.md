# Agent access

Connect a coding agent such as Claude Code or Codex CLI to Tangow over MCP. You can ask what you decided last week or set up a team of bots without filling out each form. Your agent connects to your own Tangow server at `/mcp`.

## Choose what the agent can do

All three permissions start off. Choose any combination. Only the permissions the client requests appear. Reconnect an existing client to give it chat access.

### Read your memory

This permission (`tangow:memory`) covers all your spaces. It does not need a space picker.

- `ask_memory` asks the same search agent your primary bot uses. It searches saved memories, including accessible channel memories, and past conversations. You get an answer and the sources the agent read. It needs an existing primary bot that can use remote memory. Each search can take up to 45 seconds and uses your configured search model, with the primary bot’s model as a fallback. Model usage may cost money and appears under the primary bot.
- `read_messages` reads your direct conversation with one of your own bots by exact name or ID. It returns messages in chronological order and attachment names. Each message is from `user`, `bot` or `voice`, the voice assistant answering alone. Use `olderCursor` as `before` for the preceding page. It excludes channels, bots shared with you, reasoning, tool steps and exchanges between bots. Archived bots and bots restricted to local models are unavailable.

Messages sent by connected software have `from: "agent"` and a `name` in `read_messages`. The client chooses its own name.

### Talk to your primary bot

With `tangow:chat`, an agent talks to your primary bot in its usual conversation. The bot can use your apps and bots across all spaces, even if you chose a single space to configure. **The bot can repeat anything it reads to the agent, even without memory access.** Only give chat access to software you trust.

- `send_message` takes `text` and a new `requestId`. Retry with the same ID and text to get the same run. While the conversation is busy, a new request returns `busy` and leaves no message.
- `wait_for_reply` takes the returned `runId` and waits up to 45 seconds. Call again while the state is `working`. Replies include visible messages from the work the bot delegated. The agent can only follow its own requests. Once work finishes, the primary bot’s last run determines whether the request succeeded or failed.
- `stop_work` takes the same `runId` and stops that request and its delegated work. A late reply can still appear in the conversation, but it cannot restart stopped work. If the request is already `done` and only another owner’s bot still has to reply, there is nothing to stop: call `stop_work` again if that reply starts new work. Your own conversation and another owner’s bot can continue separately.

If the bot is `waiting`, the agent can use `send_message` to answer a simple question marked `answerWith: "send_message"`. Open Tangow for anything marked `tangow_app`, including questions from a former primary bot, approvals, drafts, secrets and computer takeover. To answer a question yourself, use its card. Typing in the conversation sends a separate message.

Actions you always allow can happen without asking. Other sensitive actions require your approval even with automatic review on. The bot can still search the web, read pages and use its computer and browser without asking. Neither the bot nor its delegates can file feedback with the server operator through chat.

Chat accepts text only. It cannot target another bot, post to a channel or start a routine directly. Neither the primary bot nor its delegates can create or change bots or routines through chat. The agent must use the separate configuration tools with the Configure a space permission. This covers the bot's own tools, not the files on its computer, where a bot can keep a skill. In the conversation, `via` shows the name the client gave itself. Older apps may omit it.

### Configure a space

This permission (`tangow:configure`) applies to one space. If the client requests configuration and you belong to several spaces, choose one before approving access.

With configuration access, agents that support MCP Skills (`io.modelcontextprotocol/skills`) can discover and load the `create-bot` skill automatically when you ask for a bot or a team. Older agents can read the same instructions with `get_team_design_guide`. Memory access alone gives the agent neither.

| Tools | What the agent can change |
| --- | --- |
| `list_bots`, `create_bot`, `update_bot` | Name, title, description and instructions. Set up your primary bot in Tangow first. A creation key (`spawnKey`) makes a retry safe. |
| `list_channels`, `create_channel`, `update_channel` | Name, description, bots and which bot answers by default. The same bot membership rules apply as in Tangow. The agent cannot add or remove people. |
| `list_routines`, `create_routine`, `update_routine` | Name, prompt, recurring schedules, timezone, webhook and GitHub triggers, notifications and whether the routine is active. New schedules use your timezone when available, otherwise UTC. One-time reminders and message triggers stay in Tangow. The agent cannot turn off tool approval. Changing a prompt or enabling a webhook or GitHub trigger through MCP restores the approval requirement. |
| `list_skills`, `read_skill`, `create_skill`, `update_skill` | Read skill descriptions, visibility and available Markdown bodies. Create or edit reusable instructions. Read-only skills cannot be edited. For skills on a shared volume, Tangow returns only metadata and an empty body. |
| `get_team_design_guide` | Read guidance on designing a bot or a team: what to create, when to propose it to you first and how to write its instructions. |

Configuration access alone cannot send messages, start a bot run, approve actions, delete or archive items, or manage credentials or connections. An active routine can run later at its scheduled time or when an event triggers it. Bot instructions and skills can influence what your bots do next.

## What leaves Tangow

Only connect agents you trust. Your agent can send tool results to its model provider, including memory excerpts, direct messages, attachment names and any configuration you let it read. A memory search also sends the question and relevant evidence to the model you use in Tangow. It starts without chat context and adds nothing to a thread.

Tangow masks known deployment secrets and registered agent secrets from your spaces in memory answers, sources, direct messages and chat replies. **A secret pasted into a message and never registered can still be visible.** Keep secrets out of messages, bot instructions, routine prompts and skills.

## Before you connect

Your server must be reachable on one public origin, and that origin must be the same everywhere. Set `WEB_ORIGIN` and `BETTER_AUTH_URL` to it. The agent discovers sign-in through that origin and then calls `/mcp` on it. A different host or port makes the client reject the server.

| Where | Endpoint to give the client |
| --- | --- |
| Your server | `https://tangow.example.com/mcp`, with your own origin in place of `tangow.example.com` |
| Local development | `http://127.0.0.1:5173/mcp` |

## Connect a client

Open Settings → External agents on web, desktop or mobile. Choose Connect an agent if you already have one. Copy the command for your computer or share it from your phone. The examples below use a sample server.

Each client registers itself with your server (dynamic client registration), opens your browser to sign in, and asks which space to configure when several qualify. Check where the page says the access goes, because a client chooses its own name. Choose the space and the access, then select Allow.

| Client | Connection | Checked |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | From your machine | 2.1.358, scope discovery checked 2026-12-30 |
| [Codex CLI](https://developers.openai.com/codex/cli/reference/) | From your machine | 0.180.0, scope discovery checked 2026-12-30 |
| Cursor desktop | From your machine | Not verified, see Cursor's MCP documentation |
| [Claude.ai and Claude Desktop](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | From Anthropic's cloud | 2026-12-12, no version shown on the manual |

### Claude Code

```sh
claude mcp add --scope user --transport http tangow https://tangow.example.com/mcp; claude mcp login tangow
```

You can also run `/mcp` in Claude Code, pick the server and sign in from there. `claude mcp remove --scope user tangow` forgets the connection on your machine but does not revoke it in Tangow. You can [revoke access](#revoke-access) there.

### Codex CLI

```sh
codex mcp add tangow --url https://tangow.example.com/mcp
```

Both CLIs request the permissions advertised by Tangow and `offline_access` for refresh tokens. Choose only the permissions you want when you sign in. Run `codex mcp login tangow` only if the browser did not open or you want to reconnect.

### Cursor desktop

Add `https://tangow.example.com/mcp` as a remote HTTP server as the manual describes, then use the client's own sign-in for that server.

### Claude.ai and Claude Desktop

Add a custom connector from the manual's menu path. Enter the endpoint, choose OAuth, then "Automatic registration (DCR)". These connectors are optional. Anthropic's cloud makes the calls, so the server must be publicly reachable over HTTPS on port 443 (an address with another port is not supported). Tangow itself needs no hosted service.

### Check the connection

Ask the agent to run `list_bots` for the space you chose, or use `ask_memory` to look up a past decision. Only tools covered by your permissions appear.

## Revoke access

Open Settings → External agents on web, desktop or mobile. Select the agent, choose Revoke access and confirm with Revoke. The client's next call fails right away. A pending wait ends when it detects the revocation.

- Reconnecting a client can register it again as a new app. Revoke the old entry separately.
- Each approval is interactive. Nothing connects without you in the browser.
- A client that replays an old refresh token outside the short reuse interval is treated as compromised. Its access can be cut for every space it was approved for.

## For maintainers

Before a release, connect each client above with a fresh registration (public HTTPS for the cloud clients), revoke it, remove the test connection, and correct this page where a manual has moved on. Record the client version or the ISO date next to its row. Both CLIs completed sign-in against a local test server. Verify public HTTPS sign-in separately.
