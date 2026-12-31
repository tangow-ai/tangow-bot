# Agent access

Let an external agent configure one Tangow space, talk to your primary bot, or both. You approve each connection in the browser, choose what it can do, and can revoke it at any time. No hosted service is required: the agent talks to your own server at `/mcp`.

## What an agent can and cannot do

You choose the access when you connect it. To change it later, connect the client again and revoke the old entry.

| Access | What the agent can do |
| --- | --- |
| Configure a space | List, create and update bots, groups, routines and skills in that space, and read a short guide for designing a team of bots |
| Read messages | Read your conversation with your primary bot, wait for its replies and see what it is waiting for |
| Read and send messages | The same, and send it messages, answer its questions and stop its work |

An agent cannot delete or archive anything, and it cannot manage credentials or connections. It never reads credentials or connections. Secrets stay with you: enter them in Tangow, and never give one to an agent.

### Talking to your primary bot

- The agent talks to your primary bot only. That bot can use your apps and bots in all your spaces, as when you write to it yourself.
- A message follows the same approval rules as one you type in Tangow. When the bot needs an approval, a secret or your hands on its computer, the agent can tell you, and you answer in Tangow.
- A message puts aside a routine or bot the primary bot had proposed. It never discards a waiting mail draft: answer that one in Tangow first.
- Work handed to another bot can finish later. The agent then has to ask again: Tangow notifies your devices, not the agent.

## Before you connect

Your server must be reachable on one public origin, and that origin must be the same everywhere. Set `WEB_ORIGIN` and `BETTER_AUTH_URL` to it. The agent discovers sign-in through that origin and then calls `/mcp` on it. A different host or port makes the client reject the server.

| Where | Endpoint to give the client |
| --- | --- |
| Your server | `https://tangow.example.com/mcp`, with your own origin in place of `tangow.example.com` |
| Local development | `http://127.0.0.1:5173/mcp` |

## Connect a client

Each client registers itself with your server (dynamic client registration), opens your browser to sign in, and asks which space to configure when several qualify. Choose the space and the access, then select Allow.

| Client | Connection | Checked |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | From your machine | 2026-12-12, no version shown on the manual |
| [Codex CLI](https://developers.openai.com/codex/mcp/) | From your machine | Not verified, follow the manual |
| Cursor desktop | From your machine | Not verified, see Cursor's MCP documentation |
| [Claude.ai and Claude Desktop](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | From Anthropic's cloud | 2026-12-12, no version shown on the manual |

### Claude Code

```sh
claude mcp add --transport http tangow https://tangow.example.com/mcp
claude mcp login tangow
```

You can also run `/mcp` in Claude Code, pick the server and sign in from there. `claude mcp remove tangow` forgets the connection on your machine but does not revoke it in Tangow: see [Revoke access](#revoke-access).

### Codex CLI and Cursor desktop

Add `https://tangow.example.com/mcp` as a remote HTTP server as the manual describes, then use the client's own sign-in for that server. Both connect from your machine.

### Claude.ai and Claude Desktop

Add a custom connector from the manual's menu path. Enter the endpoint, choose OAuth, then "Automatic registration (DCR)". These connectors are optional: Anthropic's cloud makes the calls, so the server must be publicly reachable over HTTPS on port 443 (an address with another port is not supported). Tangow itself needs no hosted service.

### Check the connection

Ask the agent to run `list_bots`: it should list the bots of the space you chose. If it can only read messages, ask for `read_conversation` instead.

## Revoke access

Open Settings → Account → Connected apps on web or desktop, find the client, then select Revoke. The client's next call fails right away.

- Reconnecting a client can register it again as a new app: revoke the old entry separately.
- Each approval is interactive. Nothing connects without you in the browser.
- A client that replays an old refresh token outside the short reuse interval is treated as compromised: its access can be cut for every space it was approved for.

## For maintainers

Before a release, connect each client above with a fresh registration (public HTTPS for the cloud clients), revoke it, remove the test connection, and correct this page where a manual has moved on. Record the client version or the ISO date next to its row. The Codex CLI and Cursor rows are waiting for such a check.
