# Serve Tangow configuration tools over MCP

## 1. Resource server boundary

Add stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at exactly the pathname `/mcp`. Before SPA fallback reuse the existing API upstream. In `infra/compose/Caddyfile.{prod,cloudflare.example}` use `handle /mcp` with the same `api:3100` block as RPC. In both dev and preview maps of `apps/web/vite.config.ts` use `"^/mcp(?:\\?|$)": apiProxy` since Vite matches the URL including its query. Preserve query, authorization, body and the outbound `/mcp/oauth/callback` web route.

**Access limits.** No credential or connection management (including `bots.addDeclaredMcp`), no new reads of credentials, connections, threads or messages, no secret fields or conversation text in results. Agents leave secrets for the person to enter in Tangow and never ask for them.

### 1.1 Grant contract

Slice 1 must export exactly this new contract from `@tangow/auth`. Slice 2 needs no OAuth tables or session lookup.

```ts
import type { PrismaClient } from "@tangow/db"

export type McpGrantResult =
  | { status: 200; grantId: string; userId: string; spaceId: string;
      email: string; isDeploymentOwner: boolean }
  | { status: 401 }
  | { status: 403 }
  | { status: 503 }

export interface McpGrants {
  readonly resourceMetadataUrl: string
  resolveMcpGrant(token: string): Promise<McpGrantResult>
  recordMcpUse(grantId: string): Promise<void>
}

export declare function createMcpGrants(prisma: PrismaClient, config: {
  authUrl: string
  signupsEnabled: string | undefined
  signupAllowlist: string | undefined
}): McpGrants
```

In `apps/api/src/app.ts` add `mcpGrants?: McpGrants` to `createApp` overrides and destructure it before merging environment settings. At startup set `const grants = mcpGrants ?? createMcpGrants(prisma, env)` and inject `grants` and the existing router into the route. Tests can pass a plain object. The factory sets `resourceMetadataUrl` to `new URL(config.authUrl).origin + "/.well-known/oauth-protected-resource/mcp"`. This uses the configured public origin even behind a proxy.

Every lookup requires a current, unrevoked token covered by a live grant for this resource, current user policy eligibility and exact space membership. Only 200 admits. Refusals are values. See §2 for refusal statuses and lookup exceptions, and §2.1 step 5 for usage recording.

## 2. HTTP requests

Mount the exact route after request logging and before global CORS in `app.ts`. Implement the handler in `apps/api/src/mcp/http.ts`. Never log queries, credentials or bodies. No new rate limiter or Better Auth throttling. Stop at the first failure. Outside the SDK, bodies are empty unless specified below.

1. **Origin.** Reject a supplied empty or untrusted Origin (`isTrustedOrigin(origin,env)` in `app.ts`) with 403 before CORS, even on OPTIONS. No challenge or CORS headers. Allow absent Origin without CORS headers. For trusted origins use route-local Hono CORS with the exact origin, credentials, `Vary: Origin`, allowed method POST, allowed headers `Authorization, Content-Type, Accept, MCP-Protocol-Version` and exposed `WWW-Authenticate`. Omit max-age. Return 204 on all remaining OPTIONS without lookup.
2. **Credential.** On every other request, including GET, DELETE, initialize and list, read `c.req.raw.headers.get("authorization")`. Only null means missing. Match the entire Fetch-normalized value against `/^Bearer +([A-Za-z0-9._~+\/-]+=*)$/i`. Duplicate fields arrive comma-joined and fail, as do an empty token and other schemes. Only on a match await `resolveMcpGrant` once with the unchanged capture. This handler never enters the app’s `/rpc/*` middleware or `sessionHeaders`. Ignore cookies, `x-tangow-space-id` and any other space hints.
3. **Actor.** On 200 use `ActorSchema.safeParse({userId,spaceId,email,isDeploymentOwner})` from `@tangow/contracts` (`packages/contracts/src/ids.ts`). A failed parse or empty grant ID means **invalid actor**. Otherwise use the parsed actor and keep `grantId` separate. Deployment ownership adds no MCP override.
4. **Method and size.** Non-POST → 405 with `Allow: POST`. Then apply `requestBodyLimit(MAX_RPC_REQUEST_BYTES)`, both exports from `apps/api/src/request-body-limit.ts`. Keep its 413 JSON `{"error":"Request body is too large."}`.

Use the [Bearer challenge](https://www.rfc-editor.org/rfc/rfc6750.html) `WWW-Authenticate: Bearer resource_metadata="<resourceMetadataUrl>"` with the injected URL, only as follows.

| Condition | Status | Challenge |
| --- | --- | --- |
| Missing Authorization | 401 | Base only |
| Malformed credential or lookup 401 (invalid access) | 401 | Append `, error="invalid_token"` |
| Lookup 403 (insufficient scope after all other grant checks) | 403 | Append `, error="insufficient_scope", scope="tangow:configure"` |
| Lookup 503 (storage or policy unavailable), thrown or rejected lookup, or invalid actor | 503 | None |

### 2.1 SDK dispatch

Add `@modelcontextprotocol/sdk@1.30.0` and `zod@4.6.2` as direct dependencies of `apps/api`. Use the limited `c.req.raw` as `request`.

1. Parse once with `await request.json()`. Invalid or empty JSON takes precedence over media checks. Return HTTP 400 JSON `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error: Invalid JSON"}}`, matching the SDK. For each `tools/call` with non-null, non-array object `params` and **absent** own `arguments` add `arguments:{}`. Do this for a single message or each array element. Leave everything else unchanged.
2. Per POST reaching dispatch create a fresh `McpServer({name:"tangow",version:apiVersion},{instructions})` with the version in `apps/api/package.json` and §4’s text. Register §3 and connect a fresh `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})`. Call `transport.handleRequest(request,{parsedBody})`. No SSE, replay or persistent session.
3. Relay SDK results unchanged. Version 1.30.0 handles negotiation through `2025-11-25`, requires Accept including both `application/json` and `text/event-stream` (406), then JSON Content-Type (415). Its batch and protocol behavior below needs no custom dispatcher.
4. Race dispatch with `request.signal` abort (client disconnect), including an already aborted signal. In `finally` remove the listener and await `server.close()` once, which closes the connected transport. Close the transport directly if connection failed. Closing alone can leave a pending JSON response unresolved, hence the race. If aborted before handoff, stop before step 5 without sending a result. Cancellation cannot undo committed writes.
5. **Usage recording.** Update only the grant’s last use for Connected apps, without per-action Activity attribution. Immediately before returning HTTP 200 JSON (including errors) or 202, launch `recordMcpUse(grantId)` once per HTTP request. Use `void Promise.resolve().then(() => grants.recordMcpUse(grantId)).catch(() => {})` so throws, rejections and stalled writes never delay or change the response. A later disconnect does not undo accounting.

| SDK input | HTTP and JSON-RPC behavior |
| --- | --- |
| Invalid envelope, including any invalid batch element | 400, `id:null`, `error.code=-32700` before any dispatch |
| Initialize with another message | 400, `error.code=-32600` |
| No requests, including notifications alone or `[]` | 202 empty |
| One or more requests, optionally with notifications | 200 after all replies, single object for one reply or array for several. No notification replies. Match by ID, no ordering or atomicity guarantee. |
| Unknown method with ID | 200, top-level `error:{code:-32601,message:"Method not found"}` |
| `tools/call` with `arguments:null` | 200, top-level `error.code=-32603` before tool validation |

## 3. Tool contracts

**New work.** In `apps/api/src/mcp/tools.ts` register exactly the tools below. Each RPC tool callback uses `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server` using the existing `createRouter` instance from `apps/api/src/router.ts`. Set `signal=AbortSignal.any([request.signal,extra.signal])` from HTTP and the SDK callback. Pass the entire parsed object to the named procedure, with no field picking or added space. Call `bots.list()` and `groups.list()` without arguments because their procedures have no input.

**Reading §§3.2–3.5.** The tables specify new tool bindings. Parentheses mark optional inputs. **Contract** marks existing Zod behavior checked first by the SDK. **Router** marks existing RPC behavior and side effects. Relay both without reimplementing them. The actual contracts and router win on discrepancies. Keep §1’s access limits when reconciling any drift. Beyond registration, **New** marks projections in §3.1’s schema file.

### 3.1 Schemas and errors

| Schema source | Work |
| --- | --- |
| Existing `packages/contracts/src/domain.ts` | Reuse `CreateBotInput, UpdateBotInput, CreateGroupInput, UpdateGroupInput, CreateRoutineInput, CreateAgentSkillInput, UpdateAgentSkillInput` and `BotSchema, GroupSchema, GroupMemberSchema, GroupPersonSchema, RoutineSchema, AgentSkillCatalogEntrySchema, AgentSkillSchema`. |
| New exports in `packages/contracts/src/rpc.ts` | Name the existing `botId` object `ListRoutinesInput`, and extract the inline routine update and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput`. Reuse these objects in RPC. Keep the outer `.optional()` only on the skill list RPC. No validation changes. |
| New `apps/api/src/mcp/schemas.ts` | Define `EmptyInput=z.object({})`, `McpBotSchema`, `McpGroupSchema` and the result wrappers below. |

Pass complete objects as `registerTool`’s `inputSchema`. Zod 4 keeps the fields discoverable and `safeParseAsync` runs refinements. Passing `.shape` loses checks. Keep schema metadata as is. Add no field descriptions, titles or annotations. Use §4’s tool descriptions.

**Success.** For RPC tools parse `{result:rpcValue}` through `outputSchema=z.object({result:…})` with the table’s result schema (`[]` means array). Return the parsed object as `structuredContent` and `content:[{type:"text",text:JSON.stringify(structuredContent)}]`. This projects every element before serialization. Keep `threadId,unread` as metadata and return empty lists as `[]`.

**SDK rejection.** The `arguments:null` row in §2.1 is the exception and takes precedence. For a well-formed call with an unknown tool or invalid tool input, the SDK returns HTTP 200 with a JSON-RPC `result` of `{isError:true,content:[{type:"text",text:message}]}`. No RPC, top-level error or structured content. Assert §4’s SDK messages without rewriting them.

**New adapter mapping.** Catch RPC and output parsing failures inside the callback. Return a tool result with `isError:true`, `structuredContent:{code,message}` and `content:[{type:"text",text:message}]`. Use §4’s adapter table. Classify the thrown value itself, without traversing `cause` or trusting arbitrary `code` properties.

### 3.2 Bots

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_bots` → `bots.list` | EmptyInput | McpBotSchema[] |
| `create_bot` → `bots.create` | CreateBotInput `name (title, description, instructions, notifyOnFinish, color, computerMode, spawnKey)` | McpBotSchema |
| `update_bot` → `bots.update` | UpdateBotInput `botId (name, title, description, instructions, notifyOnFinish, color, shapeSeed, avatarCharacter, memoryScope, sectionId, voiceId, autoSpeak, chattyReplies, modelProvider, modelId, thinkingLevel, teamChatAmbientEnabled, teamChatRules)` | McpBotSchema |

**New.** `McpBotSchema = BotSchema.omit({preview:true})`.

**Contract.** Instructions allow 20,000 characters. Computer mode (team by default or dedicated) and trimmed `spawnKey` (1–120 characters) are creation-only. Only `shapeSeed, memoryScope, sectionId, voiceId, modelProvider, modelId, thinkingLevel` accept null on update. `UpdateBotInput.superRefine` requires both model fields set, both null or both omitted. Either partial pair fails at `modelId`.

**Router** (`packages/db/src/repos.ts`). List active (`archivedAt:null`) owned and shared bots in this space. Owned results include instructions. These shared values already come from RPC.

| Fields | Shared values |
| --- | --- |
| id, spaceId, name, color, shapeSeed, avatarCharacter, createdAt, updatedAt | Unchanged |
| threadId, status, unread | Viewer’s own |
| title, description, instructions, teamChatRules | Empty strings |
| computerMode | team |
| isOwner, notifyOnFinish, autoSpeak, chattyReplies, teamChatAmbientEnabled, webhookConfigured | false |
| sectionId, archivedAt, parentBotId, memoryScope, voiceId, modelProvider, modelId, thinkingLevel, spawnKey | null |

Create also creates a thread. Only `create_bot` supports replay. The same key for the same user and space returns the active bot without comparing other valid inputs. Reusing an archived bot’s key frees it for a new bot. Another space is independent.

Update only active owned bots. Model selection requires a connected provider and a known model or the credential’s default. Either failure yields `BAD_REQUEST`. Use §4’s adapter table for the message. Configuration itself needs no default model.

### 3.3 Groups

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_groups` → `groups.list` | EmptyInput | McpGroupSchema[] |
| `create_group` → `groups.create` | CreateGroupInput `name, botIds (description, userIds)` | McpGroupSchema |
| `update_group` → `groups.update` | UpdateGroupInput `groupId (name, description, botIds, userIds, leadBotId, pinned, sectionId)` | McpGroupSchema |

**New.** `McpGroupSchema = GroupSchema.omit({preview:true})` returns `id, spaceId, name, description, pinned, sectionId, archivedAt, members, people, creatorId, canManage, leadBotId, threadId, unread, updatedAt, createdAt`.

**Contract.** Supplied `botIds` must contain 1–6 distinct IDs. `userIds` must be distinct. Only `leadBotId,sectionId` accept null on update.

- `members` contains `GroupMemberSchema` summaries `botId, name, color, shapeSeed, avatarCharacter, status?, canUse`. No nested bot DTO or extra blanking.
- `people` contains `GroupPersonSchema` entries `userId, name, image`.

**Router** (`packages/db/src/groups.ts`). List unarchived groups in this space with the actor in `people` and at least one unarchived member bot, even if none has `canUse:true`. Create includes the creator and creates a thread. Require space members. Added bots must be active in this space and owned by the actor or shared with the space or actor. Existing members may stay after sharing ends.

Participants can change their pin and section. Only the creator manages shared fields (`canManage = creatorId === actor.userId`). Nobody inherits that power if the creator leaves. A noncreator mixing personal and shared edits gets `NOT_FOUND` and neither change commits. Arrays replace lists, retaining the creator. A specified non-null lead must belong to the resulting group. Removal can cancel runs and disables removed people’s routines posting here. The router handles cancellations and omits run IDs.

### 3.4 Routines

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_routines` → `routines.list` | ListRoutinesInput `botId` | RoutineSchema[] |
| `create_routine` → `routines.create` | CreateRoutineInput `botId, name, prompt (crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval)` | RoutineSchema |
| `update_routine` → `routines.update` | UpdateRoutineInput `routineId (name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, runAt)` | RoutineSchema |

**Contract.** `RoutineSchema` returns `id, botId, name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, lastRunAt, lastRunStatus, lastRunFailureKind, nextRunAt, createdAt`. No webhook URL or output projection. Only the `messageProvider` input accepts null. It selects a message trigger by provider key (1–50 ASCII letters, digits, dot, underscore or hyphen) without configuring a connection.

- A trigger is nonempty `crons`, `webhookEnabled:true`, `githubEnabled:true` or non-null `messageProvider`. Create defaults to `crons:[]`, inactive, UTC, notifications and triggers off, approval on. Creating without any trigger fails SDK validation at `crons`.
- Update fails there if all four trigger fields are explicitly cleared together. `runAt` is update-only and must be an ISO datetime with Z or offset. Null fails SDK validation. Unrecognized keys are stripped by Zod, including `runAt` on create.

**Router.** Require an active owned bot and routines matching the actor’s space and user with `internal:null`. An internal routine has `internal!=null` and is excluded. Listing a shared-only, missing, archived or foreign bot returns `NOT_FOUND`. A valid bot without matching rows returns `[]`. Replacing the prompt sets stored `untrustedPrompt=false`. RPC records events and schedules or cancels wakeups.

**Router timing** (`router.ts` and `packages/adapters/src/schedule-tools.ts`, `updateRoutine` with `retime=false`). A one-shot has exactly one cron whose trimmed text is `@once`. Use stored fields for omitted update keys. `crons` replaces the whole array. Missing all triggers after merging, a mixed `@once` array, or an invalid supplied update timezone → `BAD_REQUEST`. So does every rejection below.

For one-shots, **never-run** means `lastRunAt=null`. **Armed** means `active=true` with `nextRunAt!=null`. **Completed** means `nextRunAt=null` and `lastRunAt!=null`, regardless of run outcome. Updates retain `lastRunAt` across schedule changes.

| Effective schedule and operation | Existing result |
| --- | --- |
| Create one-shot | Reject active. Inactive starts with both timestamps null. |
| Create with no crons and another trigger | Keep `nextRunAt=null` even if active. |
| Create recurring | Validate all crons even if inactive. Set the earliest next time only if active. |
| Any update with `runAt` | Accept only if the stored row was a never-run one-shot with no next time and the result is an active one-shot. Set the supplied future time within 1,825 days. Thus an inactive row needs `active:true` in that call. |
| No `runAt`, result inactive or no crons | Clear `nextRunAt`. This permits disabling an armed row, switching to inactive one-shot or dropping the schedule when another trigger remains. |
| No `runAt`, result active recurring | From any one-shot state compute a new next time. Otherwise recompute on activation, changed crons or timezone, or missing next time. Reject an invalid computation. |
| No `runAt`, result active one-shot | Require a previous one-shot with a stored next time. Repeating `active:true` keeps that time. A timezone change preserves wall time and rejects a past or current result. Activation without a time, reactivation after completion and direct conversion from recurring to active one-shot all fail. |

### 3.5 Skills

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_agent_skills` → `agentSkills.list` | ListAgentSkillsInput `(botId)` | AgentSkillCatalogEntrySchema[] |
| `create_agent_skill` → `agentSkills.create` | CreateAgentSkillInput `(content, name, description, body)` | AgentSkillSchema |
| `update_agent_skill` → `agentSkills.update` | UpdateAgentSkillInput `skillId (content, name, description, body)` | AgentSkillSchema |

**Contract.**

- `AgentSkillCatalogEntrySchema` returns `id, name, description, source, readOnly, availability, visibleBotIds`.
- `AgentSkillSchema` returns `id, name, description, content, source, readOnly, createdAt, updatedAt`.

No nullable inputs. Both writes reject `content:""` at schema level. Create needs nonblank `content` or both nonblank `name,description`. Update needs at least one field beyond `skillId` (refinement at `content`).

**Router** (`apps/api/src/agent-skills.ts`). List returns the catalog in this order.

1. Managed builtins win over all namesakes using `trim().toLowerCase()`.
2. Volume entries are read-only `VolumeSkill` rows indexed from the actor’s shared workspace or a bot’s own workspace. Keep the latest `updatedAt` per source and lowercase name, also per bot for bot volumes. Preserve returned order on ties.
3. User files follow. A user and volume namesake both appear with separate IDs. With `botId` filter to visible entries and let bot volumes hide shared volume namesakes. Without it retain both.

Update first requires an owned user file. Missing or read-only IDs → `NOT_FOUND`. Both writes use the following rules.

- Nonblank `content` wins over all separately validated parts. It is the entire SKILL.md, starting with `---` fenced YAML with nonblank name and description, then optional Markdown. `parseSkillMd` and `buildSkillMd` in `packages/core/src/agent-skill.ts` parse and rebuild it. Invalid frontmatter → `BAD_REQUEST` without fallback.
- With omitted or whitespace-only `content` use separate parts. `body` is Markdown, default `""` on create. Preserve omitted parts on update. Creating or renaming to a builtin or another user file’s name using the builtin comparison → `CONFLICT`.

### 3.6 Team design guide

Register `get_team_design_guide` with `EmptyInput`. It calls no RPC and returns only `content:[{type:"text",text:file}]`. No output schema or structured content.

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the MCP module URL at startup. The API image copies source and runs tsx. Fail startup if missing. Keep it outside repository-root `skills/agent/` with no managed catalog registration because only external agents need it.

Write the English file in UTF-8 without BOM, LF endings and exactly one final LF. Limit context to 400 whitespace-separated words including YAML frontmatter (count nonempty runs of non-whitespace). Use §4’s guide file rows for the required literals. Write the remaining prose around these steps.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility using the proposal labels. Use routines for schedules or supported events and groups for coordination.
3. Obtain approval before writes. Include a stable `spawnKey` on the first `create_bot` and reuse it for deliberate retries. Never automatically replay writes. Read back first after an ambiguous response.
4. Summarize changes and apply §1’s access limits. Use §4’s guide file instructions for missing model setup and required connector sign-in when applicable.

## 4. Protocol copy

Use the English text verbatim, preserving typographic apostrophes and excluding surrounding quotation marks. Include the literals from all **Guide file** rows in §3.6’s Markdown file. The other strings belong to the protocol only.

| Context | Exact text |
| --- | --- |
| Guide file • YAML frontmatter | `name: team-design` and `description` with value “Design a Tangow team and configure it with the person’s approval.” |
| Guide file • proposal labels | “Role” · “Outcome” · “Inputs” · “Definition of done” · “Escalation” |
| Guide file • missing model setup | “Connect a model in Tangow before running the bot.” |
| Guide file • required connector sign-in | “Sign in to the connection in Tangow before running the routine.” |
| Initialize `instructions` | “Read the team design guide before creating bots or groups.” |
| Guide tool description | “Read the Tangow team design guide.” |
| RPC tool descriptions | “List {plural}.” · “Create a {singular}.” · “Update a {singular}.” Use bot, group, routine, skill and regular plurals. Exception “List routines for a bot.” |

**SDK messages**

| Rejected input | Exact message |
| --- | --- |
| Unknown tool `x` | `MCP error -32602: Tool x not found` |
| Partial bot model pair | `MCP error -32602: Input validation error: Invalid arguments for tool update_bot: Model provider and model id must both be set or both cleared at modelId` |
| Skill ID alone | `MCP error -32602: Input validation error: Invalid arguments for tool update_agent_skill: Provide at least one field to update at content` |

**Adapter table**

Match `ORPCError` by code. A **hidden-resource** error means `error instanceof IsolationError && error.message === RESOURCE_NOT_FOUND` from `@tangow/db`. Router middleware normally maps it before the callback catches it.

| Thrown value | Public code | Exact message |
| --- | --- | --- |
| `ORPCError` with `BAD_REQUEST`, including oRPC input validation and stateful router checks | `BAD_REQUEST` | “Invalid request.” Only for `bots.update` with error message exactly “Connect that model provider first” (`MODEL_PROVIDER_NOT_CONNECTED_MESSAGE` in `packages/core/src/run-failure.ts`) use “Connect that model provider in Tangow, then retry.” |
| `ORPCError` with `NOT_FOUND` or `FORBIDDEN`, or a hidden-resource error | `NOT_FOUND` to conceal existence | “Resource not found” |
| `ORPCError` with `CONFLICT` | `CONFLICT` | “Configuration conflict.” |
| `ORPCError` with `UNAUTHORIZED` | `UNAUTHORIZED` | “Authorization required.” |
| `ORPCError` with `TOO_MANY_REQUESTS` | `TOO_MANY_REQUESTS` | “Too many requests. Try again later.” |
| Everything else, including RPC output validation, projection failure, other isolation errors, `NOT_IMPLEMENTED`, unknown codes and non-RPC exceptions. Log only the affected tool name. | `INTERNAL_SERVER_ERROR` | “Tangow couldn’t complete the request.” |

## 5. Setup documentation

Write `docs/agent-access.md` in English. At PR time consult the linked official manuals and verify exact commands, config or menu paths against current stable help or menus. Record the version or web check date so readers can identify drift.

- [Claude Code](https://code.claude.com/docs/en/mcp), [Codex CLI](https://developers.openai.com/codex/mcp/) and [Cursor desktop](https://cursor.com/docs/context/mcp) use client-side HTTP connections. Show the public HTTPS Tangow origin plus `/mcp` and the local development example `http://127.0.0.1:5173/mcp` (default web proxy, substitute the configured auth origin).
- For Claude.ai and Claude Desktop use [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), “Automatic registration (DCR)” and publicly reachable HTTPS on port 443. These optional connectors reach the MCP endpoint through Anthropic’s cloud. Tangow needs no hosted service.

For each client cover dynamic registration, browser sign-in, picking a space when several qualify, Allow and verification via `list_bots`. Explain Settings → Account → Connected apps → Revoke. After revocation or expiry without a usable refresh, reconnect in the client and repeat authorization. At release manually check each path with a fresh test registration, revoke and remove the test connection afterward and correct drift before shipping.

## 6. Acceptance and delivery

Use fake data and local clients for merge checks.

1. Verify §1’s routing rules by inspecting both Caddy files without requiring Caddy in CI and exercising both Vite maps against a local stub. Include a query and negative cases `/mcp/`, `/mcpx` and `/mcp/oauth/callback`.
2. Stub §1.1. Test HTTP precedence, preflight, every challenge, lookup failures, notifications, batches, protocol errors, aborts, cleanup and §2.1 step 5’s usage recording rule.
3. In Playwright with PostgreSQL and the real contract use a local public client with dynamic registration, loopback callback and S256 PKCE. Sign in a two-space user, pick one, approve and exchange the code. Initialize, list and configure with the other space’s header. Assert only the chosen space changes. Revoke through Connected apps and require 401 on the next call with that token, even with app cookies.
4. Use SDK clients, the real router and fake event, job and model adapters. Assert 13 tools, descriptions, discovery schemas, SDK versus RPC errors, empty lists and projections. Compare UTF-8 bytes of the guide tool’s text to the source file on disk, including the final LF. Seed distinct fake strings in shared bot instructions and bot and group previews. Confirm they reach the relevant source records and appear nowhere in serialized MCP replies, including text and structured content.
5. Cover bot replay across spaces, partial model input, disconnected model, mixed participant edits, shared-only routine lookup, one-shot transitions, skill precedence, invalid frontmatter, empty update and read-only IDs.

**CHANGELOG.** Add this single bullet in slice 2 under `## [Unreleased]`. Use the edit date provisionally. Before merging to main move it to the feature PR’s merge day, reusing or creating `### YYYY-MM-DD` and `#### Added` in newest-day-first order. Remove empty headings.

- **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in Connected apps on web or desktop. See [agent access](docs/agent-access.md) for setup.
