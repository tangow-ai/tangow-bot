# Serve Tangow configuration tools over MCP

## 1. Resource server boundary

Add stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at exactly the pathname `/mcp`. Before SPA fallback reuse the existing API upstream. In `infra/compose/Caddyfile.{prod,cloudflare.example}` use `handle /mcp` with the same `api:3100` block as RPC. In both dev and preview maps of `apps/web/vite.config.ts` use `"^/mcp(?:\\?|$)": apiProxy` since Vite matches the URL including its query. Preserve query, authorization and body. Leave `/mcp/oauth/callback` on web for connections where Tangow is the client.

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

In `apps/api/src/app.ts` extend `createApp`’s existing overrides with `mcpGrants?: McpGrants`. Destructure before merging settings. Bind `const grants = mcpGrants ?? createMcpGrants(prisma, env)` once. All three config keys already exist in `AppEnv`, sourced respectively from `BETTER_AUTH_URL` (defaults to `WEB_ORIGIN`, then `http://127.0.0.1:5173`), `SIGNUPS_ENABLED` and `SIGNUP_ALLOWLIST`.

The factory sets `resourceMetadataUrl` to `new URL(config.authUrl).origin + "/.well-known/oauth-protected-resource/mcp"`. Slice 1 serves it in the API and proxies `/.well-known/oauth-*` before SPA fallback in both Caddy files and both Vite maps. Reuse those rules.

Each lookup checks a current unrevoked token covered by a live grant for this resource, exact membership and a user whose trimmed lowercase email does not end in `@messaging.invalid`. Require verified email if the signup allowlist (initialized deployment policy, otherwise environment) has entries. Finally require `tangow:configure`. Only 200 admits. See §2 for refusals.

## 2. HTTP requests

In `createApp` await `mountMcp(app,{grants,router,trusted:origin=>isTrustedOrigin(origin,env)})` from `apps/api/src/mcp/http.ts`. Pass the router returned by `createRouter` for RPC. Use `app.all("/mcp",…)` before global CORS. Hono defaults to strict paths, excluding `/mcp/`. Only `requestLogging` precedes it and already logs paths without queries. Never log queries, credentials or bodies. No new limiter or Better Auth throttling. Stop at first failure. Bodies outside the SDK are empty unless specified. Check §2.1 step 4’s abort first (499 before Origin 403 before credential 401).

1. **Origin.** Read `c.req.raw.headers.get("origin")`. Allow null (absent) without CORS. Reject `""` or failed `trusted(origin)` with 403 before CORS even on OPTIONS, without challenge. For trusted origins apply route-local Hono CORS to all subsequent responses, including errors, with the exact origin, credentials, `Vary: Origin`, allowed method POST, allowed headers `Authorization, Content-Type, Accept, MCP-Protocol-Version` and exposed `WWW-Authenticate`. Omit max-age. Return 204 on all remaining OPTIONS without lookup.
2. **Credential.** On every other request, including GET, DELETE, initialize and list, read `c.req.raw.headers.get("authorization")`. Only null means missing. Match the entire Fetch-normalized value against `/^Bearer +([A-Za-z0-9._~+\/-]+=*)$/i`. Duplicate fields arrive comma-joined and fail, as do an empty token and other schemes. Only on a match await `resolveMcpGrant` once with capture group 1 alone, unchanged. This handler never enters the app’s `/rpc/*` middleware or `sessionHeaders`. Ignore cookies, `x-tangow-space-id` and any other space hints.
3. **Actor.** On 200 use `ActorSchema.safeParse({userId,spaceId,email,isDeploymentOwner})` from `@tangow/contracts` (`packages/contracts/src/ids.ts`). A failed parse or empty grant ID means **invalid actor**. Otherwise use the parsed actor and keep `grantId` separate. Deployment ownership adds no MCP override.
4. **Method and size.** Non-POST → 405 with `Allow: POST`. Only then chain `requestBodyLimit(MAX_RPC_REQUEST_BYTES)` from `apps/api/src/request-body-limit.ts` before parsing. It checks declared size or buffers streaming bodies first, so overflow precedes JSON errors with 413 `{"error":"Request body is too large."}`.

Use the [Bearer challenge](https://www.rfc-editor.org/rfc/rfc6750.html) `WWW-Authenticate: Bearer resource_metadata="<resourceMetadataUrl>"` with the injected URL, only as follows.

| Condition | Status | Challenge |
| --- | --- | --- |
| Missing Authorization | 401 | Base only |
| Malformed credential or lookup 401 (failed §1.1 check before scope) | 401 | Append `, error="invalid_token"` |
| Lookup 403 (insufficient scope after all other grant checks) | 403 | Append `, error="insufficient_scope", scope="tangow:configure"` |
| Lookup 503 (storage or policy unavailable), thrown or rejected lookup, or invalid actor | 503 empty | None |

### 2.1 SDK dispatch

Add `@modelcontextprotocol/sdk@1.30.0` and `zod@4.6.2` directly to `apps/api`, sharing the contracts’ Zod version and instance. Use the limited `c.req.raw` as `request`.

1. Parse once with `await request.json()`. Invalid or empty JSON takes precedence over media checks. Return HTTP 400 JSON `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error: Invalid JSON"}}`, matching the SDK. For each `tools/call` with non-null, non-array object `params` and **absent** own `arguments` add `arguments:{}`. Do this for a single message or each array element. Leave everything else unchanged.
2. Per POST reaching dispatch create a fresh `McpServer({name:"tangow",version:apiVersion},{instructions})` with §4’s text. In `http.ts` use `import pkg from "../../package.json" with {type:"json"}` and `apiVersion=pkg.version`. Register §3 and connect a fresh `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})`. Call `transport.handleRequest(request,{parsedBody})`. No SSE, replay or persistent session. Ignore incoming `Mcp-Session-Id` and never issue one.
3. Relay SDK results unchanged. Version 1.30.0 handles negotiation through `2025-11-25`, requires Accept including both `application/json` and `text/event-stream` (406), then JSON Content-Type (415). The SDK rejects invalid envelopes for the entire POST before checking any tool arguments, even null.
4. **Abort and cleanup.** Check at entry and after awaits. Race dispatch and cleanup against `request.signal`, rechecking after listener installation. Always remove the listener and close once (`server.close()` after successful connect, otherwise the created transport directly). On abort before handoff return empty 499 immediately without awaiting close. Finish cleanup in the background with a one-second wait limit, swallowing errors and ignoring late results. Committed writes stand. Without abort await cleanup and return empty 500 on unexpected connect, dispatch or cleanup exceptions.
5. **Usage recording.** Handoff is the final synchronous abort check immediately before returning to Hono. Abort wins through that check. Only for a handed-off SDK 200 (including errors) or 202, launch `void Promise.resolve().then(() => grants.recordMcpUse(grantId)).catch(() => {})` once per HTTP request. This updates Connected apps last use without delaying the response. Later disconnects have no effect.

| SDK input | HTTP and JSON-RPC behavior |
| --- | --- |
| Invalid envelope, including any invalid batch element | 400, `id:null`, `error.code=-32700`, `message:"Parse error: Invalid JSON-RPC message"` before dispatch |
| Initialize with another message | 400, `id:null`, `error.code=-32600`, `message:"Invalid Request: Only one initialization request is allowed"` |
| No requests, including notifications alone or `[]` | 202 empty |
| One or more requests, optionally with notifications | 200 after all replies, single object for one reply or array for several. No notification replies. Match by ID, no ordering or atomicity guarantee. |
| Unknown method with ID | 200, top-level `error:{code:-32601,message:"Method not found"}` |
| `tools/call` with `arguments:null` | 200, top-level `error.code=-32603` before tool validation. Relay the SDK’s Zod issue JSON string unchanged (`params.arguments`, `Invalid input: expected record, received null`). |

## 3. Tool contracts

**New work.** In `apps/api/src/mcp/tools.ts` register exactly the tools below. Each RPC tool callback uses `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server`. The entire `RouterContext` in `apps/api/src/router.ts` is `{actor:Actor|null,signal?:AbortSignal}`. Use §2’s parsed actor and `signal=AbortSignal.any([request.signal,extra.signal])` from HTTP and the SDK callback. Pass the entire parsed object to the named procedure, with no field picking or added space. Call `bots.list()` and `groups.list()` without arguments because their procedures have no input.

**Reading §§3.2–3.5.** The tables specify new tool bindings. Parentheses mark optional inputs. **Contract** marks existing Zod behavior checked first by the SDK. **Router** marks existing RPC behavior and side effects. Relay both without reimplementing them. Test these expectations. If RPC changes, follow it within §1’s access limits and update tests. Beyond registration, **New** marks projections in §3.1’s schema file.

### 3.1 Schemas and errors

| Schema source | Work |
| --- | --- |
| Existing `packages/contracts/src/domain.ts` | Reuse `CreateBotInput, UpdateBotInput, CreateGroupInput, UpdateGroupInput, CreateRoutineInput, CreateAgentSkillInput, UpdateAgentSkillInput` and `BotSchema, GroupSchema, GroupMemberSchema, GroupPersonSchema, RoutineSchema, AgentSkillCatalogEntrySchema, AgentSkillSchema`. |
| New exports in `packages/contracts/src/rpc.ts` | Name the existing `botId` object `ListRoutinesInput`, and extract the inline routine update and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput`. Reuse these objects in RPC. Keep the outer `.optional()` only on the skill list RPC. No validation changes. |
| New `apps/api/src/mcp/schemas.ts` | Define `EmptyInput=z.object({})`, `McpBotSchema`, `McpGroupSchema` and the result wrappers below. |

Pass complete objects as `registerTool`’s `inputSchema`. Zod 4 keeps the fields discoverable and `safeParseAsync` runs refinements. Passing `.shape` loses checks. Preserve input metadata. Add no field descriptions, titles or annotations. Use §4’s tool descriptions.

**RPC output.** Let R be the table’s result schema (`[]` means array). RPC mappers convert dates with `toISOString()` before returning. Contracts expect strings or null where nullable. Pass RPC output unchanged to `z.object({result:R}).parse({result:rpcValue})` before serialization. Return that projection as `structuredContent` and `content:[{type:"text",text:JSON.stringify(structuredContent)}]`. Keep `threadId,unread` on each bot and group inside `result`, never in `_meta`. Empty lists stay `[]`.

**Discovery.** SDK 1.30.0 skips output validation on `isError` server-side, but after `listTools` its client validates any structured content. Register one `outputSchema` for both shapes. Use `z.strictObject` with optional fields `result:R`, `code` (enum of §4’s public codes) and `message:z.string()`. Refine to exactly the success or adapter error keys. Publish that constraint via `.meta({oneOf:[{required:["result"],maxProperties:1},{required:["code","message"],maxProperties:2}]})`.

**SDK rejection.** After §2.1 protocol checks, the SDK handles an unknown tool or invalid tool input by returning HTTP 200 with a JSON-RPC `result` of `{isError:true,content:[{type:"text",text:message}]}`. No RPC, top-level error or structured content. Assert §4’s full SDK messages including the literal `MCP error -32602:` prefix in `result.content[0].text`.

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

Create also creates a thread. Only `create_bot` supports replay. The same key for the same user and space returns the active bot without comparing other valid inputs. Reusing an archived bot’s key frees it for a new bot. A different user or space gets an independent bot.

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

**Contract.** `RoutineSchema` returns `id, botId, name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, lastRunAt, lastRunStatus, lastRunFailureKind, nextRunAt, createdAt`. No webhook URL or output projection. Only `messageProvider` accepts null on create and update (no message trigger, also the create default). It selects a message trigger by provider key (1–50 ASCII letters, digits, dot, underscore or hyphen) without configuring a connection.

- A trigger is nonempty `crons`, `webhookEnabled:true`, `githubEnabled:true` or non-null `messageProvider`. Create defaults to `crons:[]`, inactive, UTC, notifications and triggers off, approval on. SDK validation at `crons` stops a triggerless create or an update explicitly clearing all four fields together (§4). A partial update passes this check. If merging with stored fields leaves no trigger, RPC returns `BAD_REQUEST`.
- `runAt` is update-only and must be an ISO datetime with Z or offset. Null fails SDK validation. Unrecognized keys are stripped by Zod, including `runAt` on create.

**Router.** List, create and update require an active owned bot. Shared-only, missing, archived or foreign bot → `NOT_FOUND` on lookup. List and update only rows matching `actor.spaceId,actor.userId` with `internal:null`. Updating another owner’s or internal (`internal!=null`) routine returns `NOT_FOUND`. A valid bot without matching rows returns `[]`. Replacing the prompt sets stored `untrustedPrompt=false`. RPC records events and schedules or cancels wakeups.

**Router timing** (`router.ts` and `packages/adapters/src/schedule-tools.ts`, `updateRoutine` with `retime=false`). RPC leaves the bot-only retiming override off. MCP cannot set it. A one-shot has exactly one cron trimmed to `@once` and may include event triggers. Updates retain omitted fields and replace supplied arrays. Create stores an invalid timezone unchanged and uses UTC for calculations. Update rejects a supplied invalid timezone. All timing rejections, including mixed `@once` crons, yield `BAD_REQUEST`. Recurring calculations reject any cron with other than five fields, invalid syntax or no future run.

For one-shots, **never-run** means `lastRunAt=null`. **Armed** means `active=true` with `nextRunAt!=null`. **Completed** means `nextRunAt=null` and `lastRunAt!=null`, regardless of run outcome. Updates retain `lastRunAt` across schedule changes.

| Effective schedule and operation | Existing result |
| --- | --- |
| Create with `crons:["@once"]` | Reject active. Inactive starts with both timestamps null. |
| Create with no crons and another trigger | Keep `nextRunAt=null` even if active. |
| Create recurring | Validate all crons even if inactive. Set the earliest next time only if active. |
| Any update with `runAt` | Accept only if the stored row was a never-run one-shot with no next time and the result is an active one-shot. Require `now < runAt <= now + 1,825 days` and set `nextRunAt=runAt`. To move an armed never-run row, disable first, then supply `active:true,runAt`. |
| No `runAt`, result inactive or no crons | Clear `nextRunAt`. This permits disabling an armed row, switching to inactive one-shot or dropping the schedule when another trigger remains. |
| No `runAt`, result active recurring | From any one-shot state compute a new next time. Otherwise recompute on activation, changed crons or timezone, or missing next time. |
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

**Router** (`apps/api/src/agent-skills.ts`). List in this order by `source`. With `botId`, keep only entries whose `visibleBotIds` include it. Without it skip visibility filtering.

1. `builtin` entries are visible to all active owned bots. Remove all user and volume namesakes using `trim().toLowerCase()` before the final visibility filter.
2. Read-only `VolumeSkill` entries come from `shared` (all active owned bots) or `bot` (that bot only). Keep the latest `updatedAt` per source and `name.toLowerCase()` without trimming, also per bot for bot volumes. Preserve returned order on ties. Only with `botId` do bot volumes mask shared namesakes by that same comparison.
3. `user` files coexist with volume namesakes. For active owned bots `disabled` hides unconditionally, then a per-bot override wins, otherwise only private bots see `all` (default). `selected` requires opt-in.

Update first requires an owned user file. Missing or read-only IDs → `NOT_FOUND`. Both writes use the following rules.

- Validate every supplied field first. Nonblank `content` then overrides the parts. It is the entire SKILL.md, starting with `---` fenced YAML with nonblank name and description, then optional Markdown. `parseSkillMd` and `buildSkillMd` in `packages/core/src/agent-skill.ts` parse and rebuild it. Invalid frontmatter → `BAD_REQUEST` without fallback.
- With omitted or whitespace-only `content` use separate parts. `body` is Markdown, default `""` on create. Preserve omitted parts on update. Creating or renaming to a builtin or another user file’s name using the builtin comparison → `CONFLICT`.

### 3.6 Team design guide

Register `get_team_design_guide` with `EmptyInput`. It calls no RPC and returns only `content:[{type:"text",text:file}]`. No output schema or structured content.

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the module URL once inside `mountMcp`. Reject startup on read failure. The API runs source via tsx. `infra/compose/Dockerfile` already copies the Markdown. Keep it outside repository-root `skills/agent/` with no managed catalog registration because only external agents need it.

Write the English file in UTF-8 without BOM, LF endings and exactly one final LF. Limit context to 400 whitespace-separated words including YAML frontmatter (count nonempty runs of non-whitespace). Use §4’s guide file rows for the required literals. Double-quote the YAML description. Write instructions for producing a plan. Name tools exactly as registered when referenced. Other formatting is free.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility with one bullet per proposal label in listed order. Use routines for schedules, webhooks, GitHub or message events and groups for coordination.
3. Obtain approval before writes. Include a stable `spawnKey` on the first `create_bot` and reuse it for deliberate retries. Never automatically replay writes. Read back first after an ambiguous response.
4. Summarize changes and apply §1’s access limits. Give §4’s model instruction on a reported missing model or the disconnected-provider error. Give its connector instruction only if the person reports needing sign-in. No tool checks that state.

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
| Missing create triggers or all four explicitly cleared on update | `MCP error -32602: Input validation error: Invalid arguments for tool {tool}: Add a schedule, webhook, GitHub, or message trigger at crons` with `{tool}` = `create_routine` or `update_routine` respectively. |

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

Write `docs/agent-access.md` in English. The PR author verifies commands and paths against the linked manuals and stable help or menus, recording version or ISO check date beside each client in the document. If blocked, link the manual and flag the unchecked step in the PR for verification before release.

- [Claude Code](https://code.claude.com/docs/en/mcp), [Codex CLI](https://developers.openai.com/codex/mcp/) and [Cursor desktop](https://cursor.com/docs/context/mcp) use client-side HTTP connections. Show `https://tangow.example.com/mcp` (replace the origin with the public HTTPS Tangow origin) and the local development example `http://127.0.0.1:5173/mcp` (substitute §1.1’s configured origin).
- For Claude.ai and Claude Desktop use [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), “Automatic registration (DCR)” and publicly reachable HTTPS on port 443. These optional connectors reach the MCP endpoint through Anthropic’s cloud. Tangow needs no hosted service.

For each client cover dynamic registration, browser sign-in, picking a space when several qualify, Allow and verification via `list_bots`. Explain Settings → Account → Connected apps → Revoke. After revocation or expiry without a usable refresh, reconnect in the client and repeat authorization. Before shipping, the release owner checks each path with a fresh registration (public HTTPS for cloud clients), revokes, removes the test connection and corrects drift.

## 6. Acceptance and delivery

Integrate after slice 1 merges. Use fake data and local clients for merge checks.

1. In `apps/web/src/mcp-proxy.test.ts` assert §1’s Caddy matchers, upstream and order from file text. Run Vite dev and preview on ephemeral loopback ports with a local `API_PROXY_TARGET` spy. Point preview’s `build.outDir` at a temporary directory with only `index.html`. Skip the web build. Verify `/mcp` with and without query and §1.1’s metadata path reach it unchanged. Expect zero hits for `/mcp/`, `/mcpx` and `/mcp/oauth/callback`.
2. Stub §1.1. Spy on SDK close methods via Vitest prototypes, restoring after each test. Hold close pending to verify immediate 499. Test HTTP precedence, preflight, every challenge, lookup failures, notifications, batches, protocol errors, aborts, cleanup and §2.1 step 5’s usage recording rule.
3. In `apps/web/e2e/mcp.spec.ts` use isolated real PostgreSQL, real grants and a local public client discovering endpoints via the challenge and metadata. Register dynamically with loopback and S256 PKCE. Sign in a fixture with two spaces, select a uniquely named space, click `Continue` then `Allow` and exchange the code. Initialize, list and configure with the other space’s header. Assert only the chosen space changes. In `Connected apps` click `Revoke access for {clientName} in {spaceName}` then dialog `Revoke`. Require 401 on the next call with that token, even with app cookies.
4. Use SDK clients, the real router and fake event, job and model adapters. Assert 13 tools, descriptions, input and output schemas, SDK versus RPC errors after `listTools`, empty lists and projections. Compare UTF-8 bytes of the guide tool’s text to the source file on disk, including the final LF. Seed distinct fake strings in shared bot instructions and bot and group previews. Confirm they reach the relevant source records and appear nowhere in serialized MCP replies, including text and structured content.
5. Cover bot replay across spaces, partial model input, disconnected model, mixed participant edits, shared-only routine lookup, one-shot transitions, skill precedence, invalid frontmatter, empty update and read-only IDs.

**CHANGELOG.** Add this single bullet in slice 2 under `## [Unreleased]` → `### YYYY-MM-DD` → `#### Added`, newest day first. Use the implementation date in UTC until replacing it with the feature PR’s UTC merge date. Remove empty headings.

- **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in Connected apps on web or desktop. See [agent access](docs/agent-access.md) for setup.
