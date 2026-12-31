# Serve Tangow configuration tools over MCP

> Superseded. See [Agent access](../agent-access.md) for the current permissions, tools and setup.

## 1. Resource server boundary

Add stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at exactly the pathname `/mcp`. Before SPA fallback reuse the existing API upstream. In `infra/compose/Caddyfile.{prod,cloudflare.example}` use `handle /mcp` with the same `api:3100` block as RPC. In both dev and preview maps of `apps/web/vite.config.ts` use `"^/mcp(?:\\?|$)": apiProxy` since Vite matches the URL including its query. Preserve query, authorization and body. Leave `/mcp/oauth/callback` on web for connections where Tangow is the client.

**Access limits.** No credential or connection management (including `bots.addDeclaredMcp`), no new reads of credentials, connections, threads or messages, no secret fields or conversation text in results. Agents leave secrets for the person to enter in Tangow and never ask for them.

### 1.1 Grant contract

[Slice 1](2026-11-24-agent-config-mcp-1-oauth.md) §5 supplies the factory, overrides and types from `@tangow/auth`. Its §4.6 checks the token, current grant, exact membership, signup policy and scope on each lookup. Use only its return value. No direct OAuth queries or session lookup.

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

In async `createApp` (`apps/api/src/app.ts`) reuse `const grants = mcpGrants ?? createMcpGrants(prisma, env)`. The factory supplies `resourceMetadataUrl` at the shared public origin plus `"/.well-known/oauth-protected-resource/mcp"`.

## 2. HTTP requests

In `createApp` await `mountMcp(app,{grants,router,trusted:origin=>isTrustedOrigin(origin,env)})` from `apps/api/src/mcp/http.ts`. Pass the existing RPC router and close over `app.ts`’s `isTrustedOrigin`. Mount `app.all("/mcp",…)` before global CORS. Hono defaults to strict paths, excluding `/mcp/`. Only `requestLogging` precedes it and already logs paths without queries. Never log queries, credentials or bodies. No new limiter or Better Auth throttling. Stop at first failure. Unless specified, responses outside the SDK are empty. Use `application/json` for JSON bodies.

- **Origin.** Read `c.req.raw.headers.get("origin")`. Allow null (absent) without CORS. Reject `""` or failed `trusted(origin)` with 403 before CORS even on OPTIONS, without challenge. For trusted origins apply route-local Hono CORS to all subsequent responses, including errors, with the exact origin, `Access-Control-Allow-Credentials: true`, `Vary: Origin`, allowed method POST, allowed headers `Authorization, Content-Type, Accept, MCP-Protocol-Version` and exposed `WWW-Authenticate`. Omit max-age. Trusted or absent Origin on OPTIONS → 204 without lookup.
- **Credential.** On every other request, including GET, DELETE, initialize and list, read `c.req.raw.headers.get("authorization")`. Only null means missing. Match the entire Fetch-normalized value against `/^Bearer +([A-Za-z0-9._~+\/-]+=*)$/i`. Duplicate fields arrive comma-joined and fail, as do an empty token and other schemes. Only on a match await `resolveMcpGrant` once with capture group 1 alone, unchanged. This handler never enters the app’s `/rpc/*` middleware or `sessionHeaders`. Ignore cookies, `x-tangow-space-id` and any other space hints.
- **Actor.** On 200 use `ActorSchema.safeParse({userId,spaceId,email,isDeploymentOwner})` from `@tangow/contracts` (`packages/contracts/src/ids.ts`). A failed parse or empty grant ID means **invalid actor**. Otherwise use the parsed actor and keep `grantId` separate. Deployment ownership adds no MCP override.
- **Method and size.** Check the method only after admission (401 precedes 405). Non-POST → 405 with `Allow: POST`. Only then chain the Hono middleware `requestBodyLimit(MAX_RPC_REQUEST_BYTES)` from `apps/api/src/request-body-limit.ts` for every Content-Type before parsing. It checks declared size or replaces `c.req.raw` after buffering. Overflow returns 413 `{"error":"Request body is too large."}`.

Use the [Bearer challenge](https://www.rfc-editor.org/rfc/rfc6750.html) `WWW-Authenticate: Bearer resource_metadata="<resourceMetadataUrl>"` with the injected URL, only as follows.

| Condition | Status | Challenge |
| --- | --- | --- |
| Missing Authorization | 401 | Base only |
| Malformed credential or lookup 401 | 401 | Append `, error="invalid_token"` |
| Lookup 403 | 403 | Append `, error="insufficient_scope", scope="tangow:configure"` |
| Lookup 503 (storage or policy unavailable), thrown or rejected lookup, or invalid actor | 503 empty | None |

### 2.1 SDK dispatch

Pin `@modelcontextprotocol/sdk@1.30.0` and `zod@4.6.2` in `apps/api`. Use the limited `c.req.raw` as `request`.

1. Parse once with `await request.json()`. Invalid JSON → HTTP 400, JSON-RPC `{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error: Invalid JSON"}}`. In single and batch `tools/call` messages default only absent `params.arguments` to `{}` when params is an object. Leave other bodies to the SDK.
2. Create a fresh `McpServer({name:"tangow",version:pkg.version},{instructions})` using the API package version and §4’s instructions. Register §3 and create `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})`. No persistent sessions, replay or SSE.
3. In `try` connect and await `transport.handleRequest(request,{parsedBody})`. On SDK 200 or 202 only, fire `grants.recordMcpUse(grantId)` once per HTTP request, ignoring accounting failures. Return the SDK response unchanged. In `finally` await `server.close()`.

## 3. Tool contracts

**New work.** In `apps/api/src/mcp/tools.ts` register the tools in table order, guide last. Clients and tests identify them by name. Each RPC tool callback uses `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server`. The entire `RouterContext` in `apps/api/src/router.ts` is `{actor:Actor|null,signal?:AbortSignal}`. Use §2’s parsed actor and `signal=AbortSignal.any([request.signal,extra.signal])` from HTTP and the SDK callback. Pass the entire parsed object to the named procedure, with no field picking or added space. Call `bots.list()` and `groups.list()` without arguments because their procedures have no input.

**Reading §§3.2–3.5.** Parentheses mark optional inputs. Bind existing contracts to the named procedures. Leave validation, permissions and side effects to Zod and the router, subject to §1’s access limits.

### 3.1 Schemas and errors

| Schema source | Work |
| --- | --- |
| Existing `packages/contracts/src/domain.ts` | Reuse `CreateBotInput, UpdateBotInput, CreateGroupInput, UpdateGroupInput, CreateRoutineInput, CreateAgentSkillInput, UpdateAgentSkillInput` and `BotSchema, GroupSchema, RoutineSchema, AgentSkillCatalogEntrySchema, AgentSkillSchema`. |
| New exports in `packages/contracts/src/rpc.ts` | Name the existing `botId` object `ListRoutinesInput`, and extract the inline routine update and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput`. Reuse these objects in RPC. Register `list_agent_skills` with `inputSchema:ListAgentSkillsInput`. Only RPC wraps it in `.optional()`. No validation changes. |
| New `apps/api/src/mcp/schemas.ts` | Define `EmptyInput=z.object({})`, `McpBotSchema`, `McpGroupSchema` and the result wrappers below. |

Pass complete objects as `registerTool`’s `inputSchema`. Zod 4 keeps the fields discoverable and `safeParseAsync` runs refinements. Passing `.shape` loses checks. Preserve input metadata. Add no field descriptions, titles or annotations. Use §4’s tool descriptions.

**Success.** Use `outputSchema=z.object({result:R})` with R from the tool’s Result column (`T[]` means `z.array(T)`). Parse `{result:rpcValue}` with it. Zod strips unknown fields including omitted previews. Return only the parsed object as `structuredContent` plus `content:[{type:"text",text:JSON.stringify(structuredContent)}]`.

**Failure.** Catch RPC and projection errors inside the callback. Return `{isError:true,content:[{type:"text",text:message}]}` with §4’s safe text. Omit `structuredContent` on errors. SDK 1.30.0 accepts this after `listTools` and validates structured results when present.

### 3.2 Bots

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_bots` → `bots.list` | EmptyInput | McpBotSchema[] |
| `create_bot` → `bots.create` | CreateBotInput `name (title, description, instructions, notifyOnFinish, color, computerMode, spawnKey)` | McpBotSchema |
| `update_bot` → `bots.update` | UpdateBotInput `botId (name, title, description, instructions, notifyOnFinish, color, shapeSeed, avatarCharacter, memoryScope, sectionId, voiceId, autoSpeak, chattyReplies, modelProvider, modelId, thinkingLevel, teamChatAmbientEnabled, teamChatRules)` | McpBotSchema |

**New.** `McpBotSchema = BotSchema.omit({preview:true})`.

**Router.** `packages/db/src/repos.ts` owns bot visibility, creation replay by `spawnKey` and model validation. Keep viewer-specific fields. For shared bots the router already returns empty instructions to nonowners. Never restore private fields from the database.

### 3.3 Groups

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_groups` → `groups.list` | EmptyInput | McpGroupSchema[] |
| `create_group` → `groups.create` | CreateGroupInput `name, botIds (description, userIds)` | McpGroupSchema |
| `update_group` → `groups.update` | UpdateGroupInput `groupId (name, description, botIds, userIds, leadBotId, pinned, sectionId)` | McpGroupSchema |

**New.** `McpGroupSchema = GroupSchema.omit({preview:true})`. Retain the router’s member and person summaries. `packages/db/src/groups.ts` handles membership, creator-only changes and personal settings.

### 3.4 Routines

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_routines` → `routines.list` | ListRoutinesInput `botId` | RoutineSchema[] |
| `create_routine` → `routines.create` | CreateRoutineInput `botId, name, prompt (crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval)` | RoutineSchema |
| `update_routine` → `routines.update` | UpdateRoutineInput `routineId (name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, runAt)` | RoutineSchema |

Use the RPC DTO unchanged. It contains no webhook URL. Keep `runAt` update-only. Delegate ownership, trigger checks and scheduling to `apps/api/src/router.ts` and `packages/adapters/src/schedule-tools.ts`.

### 3.5 Skills

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_agent_skills` → `agentSkills.list` | ListAgentSkillsInput `(botId)` | AgentSkillCatalogEntrySchema[] |
| `create_agent_skill` → `agentSkills.create` | CreateAgentSkillInput `(content, name, description, body)` | AgentSkillSchema |
| `update_agent_skill` → `agentSkills.update` | UpdateAgentSkillInput `skillId (content, name, description, body)` | AgentSkillSchema |

Use the RPC catalog summaries and skill DTOs unchanged. `createAgentSkillsService` in `apps/api/src/agent-skills.ts` owns visibility, precedence, writable files and frontmatter. Pass optional `botId` through and preserve list order.

### 3.6 Team design guide

Register `get_team_design_guide` with `EmptyInput`. It calls no RPC and returns only `content:[{type:"text",text:file}]`. No output schema or structured content.

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the module URL once inside `mountMcp`. Reject startup on read failure. The API runs source via tsx. `infra/compose/Dockerfile` already copies the Markdown. Keep it outside repository-root `skills/agent/` with no managed catalog registration because only external agents need it.

Write the English file in UTF-8 without BOM, LF endings and exactly one final LF. Limit the whole file including YAML frontmatter to 400 whitespace-separated words. Use §4’s guide file rows for the required literals. Double-quote the YAML description. Write instructions for producing a plan. Only `create_bot` must be named. Use exact tool names throughout. Other formatting is free.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility with bullets `- {label}: {value}` in §4’s proposal order. Use routines for schedules, webhooks, GitHub or message events and groups for coordination. Keep bots reusable: a bot's fields describe its craft and name no team; team-specific mission, roles and conventions go in the group description.
3. Obtain approval before writes. Include a stable `spawnKey` on the first `create_bot` and reuse it for deliberate retries. Never automatically replay writes. Read back first after an ambiguous response.
4. Summarize changes. Restate §1’s access limits in plain English in the guide. Give §4’s model instruction on a reported missing model or the disconnected-provider error. Use its connector instruction only for a person-reported routine connection requirement. Client OAuth login belongs to §5.

## 4. Protocol copy

Use the English text verbatim, preserving typographic apostrophes and excluding surrounding quotation marks. Include the literals from all **Guide file** rows in §3.6’s Markdown file. The other strings belong to the protocol only.

| Context | Exact text |
| --- | --- |
| Guide file • YAML frontmatter | `name: team-design` and `description` with value “Design a Tangow team and configure it with the person’s approval.” |
| Guide file • proposal labels | “Role” · “Outcome” · “Inputs” · “Definition of done” · “Escalation” |
| Guide file • missing model setup | “Connect a model in Tangow before running the bot.” |
| Guide file • required connector sign-in | “Sign in to the connection in Tangow before running the routine.” |
| Initialize `instructions` | “Read the team design guide before creating bots or groups.” |
| `get_team_design_guide` | “Read the Tangow team design guide.” |
| `list_bots` · `create_bot` · `update_bot` | “List bots.” · “Create a bot.” · “Update a bot.” |
| `list_groups` · `create_group` · `update_group` | “List groups.” · “Create a group.” · “Update a group.” |
| `list_routines` · `create_routine` · `update_routine` | “List routines for a bot.” · “Create a routine.” · “Update a routine.” |
| `list_agent_skills` · `create_agent_skill` · `update_agent_skill` | “List skills.” · “Create a skill.” · “Update a skill.” |

**Adapter errors.** Match `ORPCError` from `@orpc/server` by code. Never forward raw exceptions or log arguments. For unexpected failures log only the tool name.

| Failure | Exact message |
| --- | --- |
| `bots.update` with `BAD_REQUEST` and `MODEL_PROVIDER_NOT_CONNECTED_MESSAGE` from `@tangow/core` | “Connect that model provider in Tangow, then retry.” |
| Other `BAD_REQUEST` | “Invalid request.” |
| `NOT_FOUND`, `FORBIDDEN` or `IsolationError` with `RESOURCE_NOT_FOUND` from `@tangow/db` | “Resource not found” |
| `CONFLICT` | “Configuration conflict.” |
| `UNAUTHORIZED` | “Authorization required.” |
| `TOO_MANY_REQUESTS` | “Too many requests. Try again later.” |
| Everything else including projection failure | “Tangow couldn’t complete the request.” |

## 5. Setup documentation

Write `docs/agent-access.md` in English. The PR author verifies commands and paths against the linked manuals and stable help or menus, recording version or ISO check date beside each client in the document. If blocked, replace unverified instructions with a manual link and flag the gap in the PR for verification before release.

- [Claude Code](https://code.claude.com/docs/en/mcp), [Codex CLI](https://developers.openai.com/codex/mcp/) and [Cursor desktop](https://cursor.com/docs/context/mcp) use client-side HTTP connections. Use the same public origin for `WEB_ORIGIN`, `BETTER_AUTH_URL`, discovery and `/mcp`. Show `https://tangow.example.com/mcp` with the instance origin substituted, or `http://127.0.0.1:5173/mcp` for local development. A different host or port fails the SDK resource check.
- For Claude.ai and Claude Desktop use [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), “Automatic registration (DCR)” and publicly reachable HTTPS on port 443. These optional connectors reach the MCP endpoint through Anthropic’s cloud. Tangow needs no hosted service.

For each client cover dynamic registration, browser sign-in, picking a space when several qualify, Allow and verification via `list_bots`. Explain Settings → Account → External agents → Revoke. Reconnecting may register a new client. Revoke unused connections separately. Explain that approval is interactive, and that replaying a rotated refresh outside the reuse interval (slice 1 §2.1) can disconnect the same client across spaces. Before shipping, the release owner checks each path with a fresh registration (public HTTPS for cloud clients), revokes, removes the test connection and corrects drift.

## 6. Acceptance and delivery

Integrate after slice 1 merges. Use fake data and local clients for merge checks.

1. In `apps/web/src/mcp-proxy.test.ts` assert §1’s Caddy matchers, upstream and order from file text. Run Vite dev and preview on ephemeral loopback ports with a local `API_PROXY_TARGET` spy. Point preview’s `build.outDir` at a temporary directory with only `index.html`. Skip the web build. Verify `/mcp` with and without query and §1.1’s metadata path reach it unchanged. Expect zero hits for `/mcp/`, `/mcpx` and `/mcp/oauth/callback`.
2. Inject `mcpGrants` via §1.1 with the metadata URL, an async usage spy and async lookup returning a test actor or refusal. Cover preflight, bearer challenges, method order, body limit, lookup failures and usage recording.
3. In `apps/web/e2e/mcp.spec.ts` use isolated real PostgreSQL, slice 1’s real factory and UI labels, and a local public client discovering endpoints via the challenge and metadata. Register dynamically with loopback and S256 PKCE. Sign in a fresh user and add a second space via `rpc(page,"spaces/create",{name:"Family"})` from `helpers.ts` before authorization. Choose `Family`, click `Continue`, `Allow` and exchange the code. Initialize, `list_bots` and `create_bot` sending the first space’s `x-tangow-space-id`. Verify only Family gains the bot, proving the header is ignored. In `External agents` click `Revoke access for {clientName} in {spaceName}` then dialog `Revoke`. Require 401 on the next call with that token, even with app cookies.
4. With an SDK client and the real router using local test dependencies, discover all 13 tools and exercise each once. Check arguments, projected results and a text-only RPC failure after `listTools`. Compare the guide to its source bytes. Seed distinct strings in shared bot instructions and bot and group previews. Confirm they reach source records but never serialized MCP replies, including text and structured content.

**CHANGELOG.** Add this single bullet in the final slice (2) under `## [Unreleased]` → `### YYYY-MM-DD` → `#### Added`, newest day first. Use the implementation date in UTC. The feature PR author replaces it with the UTC merge date at merge. Remove empty headings.

- **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in External agents on web or desktop. See [agent access](docs/agent-access.md) for setup.
