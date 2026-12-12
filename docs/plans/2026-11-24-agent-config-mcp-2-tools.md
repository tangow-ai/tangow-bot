# Serve Tangow configuration tools over MCP

## 1. Resource server boundary

Add stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at exactly `/mcp` in `apps/api/src/app.ts`. Proxy that exact path before SPA fallback in `infra/compose/Caddyfile.{prod,cloudflare.example}` and `apps/web/vite.config.ts` (dev and preview). Preserve headers, bodies and the existing outbound `/mcp/oauth/callback` web route.

**Access limits.** Tools cannot manage credentials or connections (including `bots.addDeclaredMcp`). The MCP adapter adds no credential, connection, thread or message reads and exposes no secret fields or conversation text. Agents must never request secrets. Leave secret entry to the person in Tangow.

### 1.1 Grant contract consumed

Inject the configured `@tangow/auth` grant contract as the sole authority on access. The transport needs no OAuth tables or browser session.

- `resolveMcpGrant(token)` admits only a current, unrevoked token covered by a live grant for this resource, an eligible user and the exact space. It reevaluates user policy on each lookup. A `status:200` result supplies `grantId,userId,spaceId,email` (strings) and `isDeploymentOwner` (boolean). A refusal supplies only `status` (401 invalid, 403 insufficient scope, 503 unavailable).
- `resourceMetadataUrl` is the absolute challenge URL. `recordMcpUse(grantId)` records usage without changing the response.

## 2. HTTP requests

Run in this order. A failure ends the request. Never log credentials, bodies or queries.

1. Use credentialed CORS. Allow absent Origin and reject any supplied untrusted Origin with 403 and no challenge via `isTrustedOrigin` in `app.ts`. Only trusted origins receive browser CORS access. CORS handles OPTIONS before authentication. This route sits outside Better Auth throttling.
2. Require exactly one `Authorization: Bearer <token>` and call `resolveMcpGrant` on every request, including initialize, list, GET and DELETE. Ignore cookies and app space headers. Bypass `sessionHeaders` in `app.ts`, which converts app bearer values into session cookies. MCP credentials cannot open an app session.
3. For an admitted request allow only POST, otherwise 405 with `Allow: POST`. Apply `requestBodyLimit(MAX_RPC_REQUEST_BYTES)` from `apps/api/src/request-body-limit.ts` before parsing (413 on overflow). Thus a missing credential takes precedence over method and size.
4. Construct `Actor={userId,spaceId,email,isDeploymentOwner}` from the admitted fields using `packages/contracts/src/ids.ts`. The flag preserves normal router behavior and grants no MCP override. Keep `grantId` outside the actor for accounting.

On an authentication refusal return no identifying detail or tool result. Use [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750.html) with the actual metadata URL substituted into `WWW-Authenticate: Bearer resource_metadata="<resourceMetadataUrl>"`.

| Condition | Status | Challenge |
| --- | --- | --- |
| Missing Authorization | 401 | Base only |
| Malformed credential or lookup 401 | 401 | Append `, error="invalid_token"` |
| Lookup 403 | 403 | Append `, error="insufficient_scope", scope="tangow:configure"` |
| Lookup 503 | 503 | None |

### 2.1 SDK dispatch

Add `@modelcontextprotocol/sdk@1.30.0` to `apps/api`. Create a fresh `McpServer({name:"tangow",version:apiVersion},{instructions})` using the version in `apps/api/package.json` and §4’s initialize text. Register §3, connect `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})` and call `handleRequest`.

In `parsedBody` default only omitted `tools/call` arguments to `{}`, including each batch element. Leave invalid values, envelopes, media types, unknown protocol methods and protocol negotiation through `2025-11-25` to the SDK. No SSE, replay or persistent session. Close on completion or abort.

On 200 JSON (including tool errors) or 202 empty notification acceptance, call `recordMcpUse(grantId)` once per HTTP request.

## 3. Tool contracts

Each tool except the guide calls the indicated procedure on `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server` with the existing `createRouter` in `apps/api/src/router.ts`. Preserve authorization, validation and side effects. Apply §1’s **Access limits**. No tool switches space. Omit optional titles and annotations.

### 3.1 Registration and errors

Define MCP-only schemas in `apps/api/src/mcp/schemas.ts`. Reuse Zod 4.6.2 schemas from `packages/contracts/src/{domain,rpc}.ts`. In `rpc.ts` export the existing `botId` object as `ListRoutinesInput` and the inline update routine and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput`. Only the skill list RPC wraps that object in `.optional()`. Define `EmptyInput=z.object({})`.

`registerTool` accepts `ZodRawShapeCompat | AnySchema`. Pass each complete object as `inputSchema`. Refined objects remain objects in Zod 4, so discovery sees their fields and `safeParseAsync` runs refinements. Flattening to `.shape` loses checks.

In the tables parentheses mark optional inputs. Each result names the schema inside `outputSchema=z.object({result:…})`. Parse before serialization, including array elements. Return `structuredContent:{result:value}` and `content:[{type:"text",text:JSON.stringify(structuredContent)}]`. Empty lists are `[]`. Omit `preview` from bots and groups. Keep RPC-provided `threadId,unread` as configuration metadata. They require no new thread reads.

- Unknown tool or SDK input rejection returns SDK `isError:true` as a normal JSON-RPC result before RPC. Its sole content item is text. The SDK embeds `-32602` in the text. There is no top-level `error` or `structuredContent`. See §3.2 for the model validation example.
- On RPC failure return `isError:true`, `structuredContent:{code,message}` and `content:[{type:"text",text:message}]`. Map `FORBIDDEN` and hidden-resource `IsolationError` to `NOT_FOUND`. Map RPC input validation to `BAD_REQUEST`. Preserve §4 codes, default to `INTERNAL_SERVER_ERROR` and use only §4 messages. Log unexpected failures by tool name without payloads, private URLs or credentials.

### 3.2 Bots

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_bots` → `bots.list` | EmptyInput | McpBotSchema[] |
| `create_bot` → `bots.create` | CreateBotInput `name (title, description, instructions, notifyOnFinish, color, computerMode, spawnKey)` | McpBotSchema |
| `update_bot` → `bots.update` | UpdateBotInput `botId (name, title, description, instructions, notifyOnFinish, color, shapeSeed, avatarCharacter, memoryScope, sectionId, voiceId, autoSpeak, chattyReplies, modelProvider, modelId, thinkingLevel, teamChatAmbientEnabled, teamChatRules)` | McpBotSchema |

`McpBotSchema = BotSchema.omit({preview:true})`. List active owned and shared bots. Owned results include instructions, so a separate get adds nothing. The following table covers every field and the values `bots.list` already supplies for shared bots.

| Fields | Shared values |
| --- | --- |
| id, spaceId, name, color, shapeSeed, avatarCharacter, createdAt, updatedAt | Unchanged |
| threadId, status, unread | Viewer’s own |
| title, description, instructions, teamChatRules | Empty strings |
| computerMode | team |
| isOwner, notifyOnFinish, autoSpeak, chattyReplies, teamChatAmbientEnabled, webhookConfigured | false |
| sectionId, archivedAt, parentBotId, memoryScope, voiceId, modelProvider, modelId, thinkingLevel, spawnKey | null |

Create also creates a thread. Instructions allow 20,000 characters. Computer mode (team or dedicated) is creation-only. Only `create_bot` supports replay. Reuse the same 1–120 character `spawnKey` on a deliberate retry. For the same user and space this returns the active bot unchanged without comparing other valid inputs. Archiving frees the key. The same key in another space creates an independent bot.

Update owned active bots only. Set both model fields to select a connected model or clear both with null. Configuration needs no default model. For an otherwise valid `update_bot` with only one model field, the text item in §3.1 reads `MCP error -32602: Input validation error: Invalid arguments for tool update_bot: Model provider and model id must both be set or both cleared at modelId`.

### 3.3 Groups

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_groups` → `groups.list` | EmptyInput | McpGroupSchema[] |
| `create_group` → `groups.create` | CreateGroupInput `name, botIds (description, userIds)` | McpGroupSchema |
| `update_group` → `groups.update` | UpdateGroupInput `groupId (name, description, botIds, userIds, leadBotId, pinned, sectionId)` | McpGroupSchema |

`McpGroupSchema = GroupSchema.omit({preview:true})` returns `id, spaceId, name, description, pinned, sectionId, archivedAt, members, people, creatorId, canManage, leadBotId, threadId, unread, updatedAt, createdAt`.

- `members` contains `GroupMemberSchema` summaries `botId, name, color, shapeSeed, avatarCharacter, status?, canUse`. No nested bot DTO or extra blanking.
- `people` contains `GroupPersonSchema` entries `userId, name, image`.

List active groups the actor participates in with an active bot. Create includes the creator and creates a thread. Require distinct space members and 1–6 distinct bots. New bots must be active in this space and owned by the actor or shared with the space or actor. Existing members may stay after sharing ends.

Participants can change their pin and section. Only the creator manages shared fields (`canManage = creatorId === actor.userId`). Nobody inherits that power if the creator leaves. A noncreator mixing personal and shared edits (e.g. `pinned,name`) gets `NOT_FOUND` for the entire call. Neither change commits. Arrays replace lists. Removal can cancel runs and disables removed people’s routines posting here. The router handles cancellations and omits run IDs.

### 3.4 Routines

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_routines` → `routines.list` | ListRoutinesInput `botId` | RoutineSchema[] |
| `create_routine` → `routines.create` | CreateRoutineInput `botId, name, prompt (crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval)` | RoutineSchema |
| `update_routine` → `routines.update` | UpdateRoutineInput `routineId (name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, runAt)` | RoutineSchema |

`RoutineSchema` returns `id, botId, name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, lastRunAt, lastRunStatus, lastRunFailureKind, nextRunAt, createdAt`. Both inputs and outputs satisfy §1’s **Access limits** and contain no webhook URL field. No projection is needed, even on create.

Only owned active bots and owned non-internal routines. Listing a shared-only, missing, archived or foreign bot returns `NOT_FOUND`. A visible owned bot without matching routines returns `[]`.

Require a schedule or trigger. Defaults are inactive, UTC, notifications and triggers off, approval on. The router validates schedules and timezones, records events and queues or reschedules eligible runs. Replacing the prompt sets internal `untrustedPrompt=false`.

`crons:["@once"]` marks the schedule type. Only `runAt` sets the firing time.

| One-shot operation | Result |
| --- | --- |
| Create inactive with this marker alone | `lastRunAt` and `nextRunAt` both null |
| Mix with another schedule or create active | `BAD_REQUEST` |
| Update this inactive, never-run row with `active:true` and `runAt` | Arm for a future ISO datetime with Z or offset within 1,825 days |
| Supply either of those fields alone on that row | `BAD_REQUEST` |
| Send only `active:true` on an already armed row | Keep its time |
| Supply `runAt` on an already armed or completed row, or reactivate a completed row | `BAD_REQUEST` |

### 3.5 Skills

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_agent_skills` → `agentSkills.list` | ListAgentSkillsInput `(botId)` | AgentSkillCatalogEntrySchema[] |
| `create_agent_skill` → `agentSkills.create` | CreateAgentSkillInput `(content, name, description, body)` | AgentSkillSchema |
| `update_agent_skill` → `agentSkills.update` | UpdateAgentSkillInput `skillId (content, name, description, body)` | AgentSkillSchema |

- `AgentSkillCatalogEntrySchema` returns `id, name, description, source, readOnly, availability, visibleBotIds`.
- `AgentSkillSchema` returns `id, name, description, content, source, readOnly, createdAt, updatedAt`.

Preserve catalog precedence. Managed builtins win over every matching trimmed, case-insensitive name. Then come volume entries (greatest `updatedAt` per source and lowercase name, also per bot for bot volumes), then user files. Matching user and volume entries both appear with separate IDs. Preserve router order even on timestamp ties. With `botId` return only entries visible to that bot, with its bot volume hiding shared volume namesakes. Without it retain both.

Create requires a complete SKILL.md or name and description. Invalid frontmatter in nonblank content → RPC `BAD_REQUEST`. Update with only `skillId` → SDK validation result before RPC. Update requires at least one change field and an owned user skill ID. Missing or read-only → `NOT_FOUND`. Nonblank content replaces the whole file and wins over parts. Otherwise body is Markdown below frontmatter. Preserve omitted parts on update. Creating or renaming to a builtin or another user file’s name → `CONFLICT`.

### 3.6 Team design guide

`get_team_design_guide` takes `EmptyInput`, calls no RPC and returns only `content:[{type:"text",text:file}]` with the exact UTF-8 guide. No output schema or structured content.

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the MCP module URL at startup. The API image copies source and runs tsx. Fail startup if missing. Keep it outside repository-root `skills/agent/` with no managed catalog registration because only external agents need it.

Keep the English guide within 400 words including frontmatter to limit per-call context. Use YAML frontmatter with `name: team-design` and §4’s frontmatter description. The slice 2 implementer writes the remaining prose. Test byte parity against the shipped file to avoid a second copy. Teach this sequence.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility with Role, Outcome, Inputs, Definition of done and Escalation. Use routines for schedules or supported events and groups for coordination.
3. Obtain approval before writes. Always supply a stable `spawnKey` on the first `create_bot` so retries can reuse it. Never automatically replay writes. After an ambiguous response read back first. For a deliberate bot creation retry follow §3.2.
4. Summarize changes. Use §4’s two guide hand-off sentences for model setup and connector sign-in. Follow §1’s **Access limits** for secret entry.

## 4. Protocol and guide copy

Keep these strings in English.

| Context | Exact text and interaction |
| --- | --- |
| Initialize `instructions` / guide tool description / frontmatter description | “Read the team design guide before creating bots or groups.” / “Read the Tangow team design guide.” / “Design a Tangow team and configure it with the person’s approval.” |
| Other tools | “List {plural}.” · “Create a {singular}.” · “Update a {singular}.” Use bot, group, routine, skill and regular plurals. Exception “List routines for a bot.” |
| BAD_REQUEST | “Invalid request.” Only for `bots.update` with error message exactly “Connect that model provider first” (`MODEL_PROVIDER_NOT_CONNECTED_MESSAGE` in `packages/core/src/run-failure.ts`) use “Connect that model provider in Tangow, then retry.” |
| NOT_FOUND | “Resource not found” (intentionally no final period) |
| CONFLICT / UNAUTHORIZED / TOO_MANY_REQUESTS | “Configuration conflict.” / “Authorization required.” / “Too many requests. Try again later.” |
| INTERNAL_SERVER_ERROR | “Tangow couldn’t complete the request.” |
| Guide hand-off only | “Connect a model in Tangow before running the bot.” / “Sign in to the connection in Tangow before running the routine.” |

## 5. Setup documentation

Create `docs/agent-access.md`. For Claude Code, Claude.ai, Claude Desktop, Codex and Cursor give the exact command, config or menu path to add the public Tangow origin plus `/mcp`, dynamic client registration choice (Claude’s “Automatic registration (DCR)”), login, space selection, approval, verification via list_bots, reconnect and revoke.

Document HTTP loopback for local CLIs and [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) using public HTTPS on port 443 through Anthropic's cloud.

Complete instructions in the tools PR against the official manuals for [Claude Code](https://code.claude.com/docs/en/mcp), Claude connectors above, [Codex](https://developers.openai.com/codex/mcp/) and [Cursor](https://cursor.com/docs/context/mcp), checking installed help or menus for version differences. At release manually verify with disposable registrations and correct drift before shipping. External services stay outside merge checks.

## 6. Acceptance and delivery

Use fake data and local clients for merge checks.

1. Check both Caddy files and both Vite maps against a local stub for exact proxy matching and outbound callback isolation. Exercise Origin, credential, method and size precedence, every challenge, notifications, batches, protocol errors, connection aborts and last-use calls.
2. Test transport with a substitute grant contract. Then exercise the full flow with the real contract and PostgreSQL. Authorize, initialize, list, configure and revoke in Connected apps. Require refusal on the next request from that same client and verify no fallback to another space.
3. Use SDK clients, the real router, seeded spaces and fake event, job and model adapters. Assert inventory, descriptions, guide bytes, discovery schemas, SDK result versus protocol errors, empty lists and response projections. Include hidden instruction and preview sentinels.
4. Cover bot replay across spaces, partial model input, disconnected model, mixed participant edits, shared-only routine lookup, inactive and armed one-shots, skill precedence, invalid frontmatter, empty update and read-only IDs.

**CHANGELOG.** Add the one feature entry in this PR. Under `## [Unreleased]` use `### YYYY-MM-DD` and `#### Added`. Start with the slice 2 PR opening date and update it to the actual feature PR merge date before merging to main.

> **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in Connected apps on web or desktop. See [agent access](docs/agent-access.md) for setup.
