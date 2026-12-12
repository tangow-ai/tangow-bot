# Let external agents configure a space over MCP

## Why

Setting up Tangow means creating bots, writing their instructions, grouping them into teams and scheduling routines, one form at a time. The person who knows what that team should look like often already works with an agent (Claude Code, Codex, Claude.ai, Claude desktop, Cursor) that knows their job, projects and constraints. Today that agent has no supported way in: the only path is the internal `/rpc` API with a copied session cookie, which carries the user's full rights, never expires on purpose and is invisible in the app.

This adds a remote MCP server to Tangow that any MCP client can connect to with a browser sign-in, scoped to one space and revocable from settings. A blank instance can then be set up from a conversation: "here are my routines and projects, build me the teams."

## What is decided

- **Transport**: one remote MCP endpoint, `/mcp` on the API, streamable HTTP, stateless.
- **Auth**: MCP-spec OAuth 2.1 from v1 (dynamic client registration, PKCE, consent), so Tangow works as a connector in Claude.ai and Claude desktop as well as in CLI agents. No personal access tokens in v1.
- **Scope**: a grant is bound to exactly one space, chosen at consent. No read/write scopes: one capability, "configure this space with the listed tools".
- **Tools are hand-picked**, not a generic export of the router. The tool list is the security boundary.
- **No deletes, no secrets, no model keys, no OAuth connections** in v1.

## What exists and is reused

| Need | Existing |
| --- | --- |
| Authorization, validation, persistence | oRPC router `apps/api/src/router.ts`, contract `packages/contracts/src/rpc.ts`. Every procedure already checks the `actor` (`userId`, `spaceId`). |
| Inputs | `CreateBotInput` (instructions up to 20k chars, `spawnKey` idempotency), `CreateGroupInput`, `CreateRoutineInput` in `packages/contracts/src/domain.ts`. |
| Auth server | better-auth 1.7.20 (`packages/auth/src/index.ts`). `@better-auth/oauth-provider@1.7.20` matches it and ships authorization server metadata, dynamic client registration, consent, `postLogin` account selection and `consentReferenceId`. |
| MCP server SDK | `@modelcontextprotocol/sdk` 1.30.0, already a dependency of `packages/adapters`. |

## Architecture

### Authorization flow

1. The client calls `/mcp` without a token and gets `401` with `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource`, which names Tangow's authorization server.
2. The client registers itself (dynamic client registration) and opens the browser on `/oauth2/authorize`.
3. The user signs in with their usual Tangow account.
4. **Space selection** uses the plugin's `postLogin` hook: if the user belongs to more than one space, the web app shows a space picker, stores the choice on the session, then calls `/oauth2/continue`. With one space it is skipped. It cannot move onto the consent page: `/oauth2/consent` only takes `accept`, `scope`, `claims` and `oauth_query`, and `consentReferenceId` is read from the session before consent.
5. **Consent** page in the web app: client name, chosen space, Allow / Deny. `consentReferenceId` returns the `spaceId`, so a consent is per client and per space.
6. The grant is recorded with `userId` and `spaceId`.

**Opaque access tokens.** The `jwt` plugin stays off (`disableJwtPlugin`): access and refresh tokens are opaque and checked in the database on every `/mcp` call. Revocation is immediate and no signing key or JWKS is published. `/mcp` already reads the database for strict membership, so stateless validation would buy nothing.

**Route allowlist.** The `/oauth2/*` routes go through the existing `/api/auth/*` mount. The plugin also mounts client administration and consent management (`create-client`, `get-clients`, `update-client`, `delete-client`, `get-consent(s)`, `update-consent`, `delete-consent`, `introspect`, `userinfo`, `end-session`, `public-client*`). `isBlockedAuthPath` allows only what the MCP flow needs (`authorize`, `continue`, `consent`, `register`, `token`, `revoke`, and the metadata documents) and blocks the rest, as it already does for `/organization/*`. Revocation from the app goes through `oauthGrants.revoke`.

### Token to actor: strict membership

`requireMembership` (`packages/db/src/scope.ts:35`) falls back to the user's default space when the requested one is no longer valid. That is right for the app (the client follows the space bootstrap returns) and wrong for a grant: an agent removed from a space would silently write into another one. `/mcp` resolves the actor with a strict lookup on the token's `spaceId` and answers `401` when the membership is gone. Same deployment settings as `requireMembership`, no fallback.

### Tools over the router

`/mcp` builds the actor, then calls procedures in-process with oRPC's `createRouterClient(router, { context: { actor } })`. No logic is duplicated: authorization, validation and side effects stay in the procedures. Tools register the contract's zod inputs as they are, with no hand-written conversion; the procedure validates again, including refinements that JSON Schema cannot express.

| Tool | Procedure |
| --- | --- |
| `list_bots` (instructions included) | `bots.list` + `bots.get` |
| `create_bot`, `update_bot` | `bots.create`, `bots.update` |
| `list_groups`, `create_group`, `update_group` | `groups.*` |
| `list_routines`, `create_routine`, `update_routine` | `routines.*` |
| `list_agent_skills`, `create_agent_skill`, `update_agent_skill` | `agentSkills.*` |
| `get_team_design_guide` | none: returns the team design skill (below) |

Tool results that depend on something only the user can do in the app (no model configured yet, a connector to sign in to) say so in one sentence, so the agent can hand it back to the user.

### Team design guidance

Creating bots is easy; creating the right team is not. The server ships one skill, `team-design`, that tells the agent how to go from outcomes to a team: start from the outcomes (what result, for whom, how often, how you know it is done), one bot per responsibility with a fixed instructions template (role, outcome, inputs, definition of done, when to escalate), routines from recurring outcomes and triggers from reactive ones, a group only when bots must coordinate, propose the team to the user before creating anything, create with `spawnKey` so a rerun never duplicates, and hand back what only the user can do (model, connections, secrets).

One source: `apps/api/src/mcp/skills/team-design/SKILL.md`. It reaches every client through what each one supports today:

- **Server `instructions`** (sent at `initialize`): one sentence telling the agent to read the guide before creating bots or teams.
- **`get_team_design_guide` tool**: returns the file. Every MCP client can call a tool.

The MCP Skills extension (SEP-2640: `skills/list`, `skills/get` and a `skill://` resource) is deferred until a target client loads skills through it; it will then serve the same file. The skill is not added to the managed `skills/agent` family: every managed skill costs a catalog line on every bot run, and no Tangow bot designs teams yet.

### Connected apps (revocation)

Settings gets a **Connected apps** list: client name, space, last used, **Revoke**. It is the only management UI; there is nothing to create by hand. Web and desktop share it through `@tangow/ui-web`, backed by one RPC pair (`oauthGrants.list`, `oauthGrants.revoke`). Mobile has no native row in v1: grants are created and revoked where the agent is connected, and the web app stays reachable from a phone in an emergency. Revisit when someone asks to revoke from the mobile app.

## Out of scope for v1

| Deferred | Revisit when |
| --- | --- |
| Personal access tokens | A script or CI job needs access without a browser. Purely additive: `/mcp` would accept both token kinds. |
| Deletes, archive | A real setup session shows the agent needs to clean up after itself. |
| Model keys, secrets, OAuth connections | Never through the agent by default; they need the user's own hands. |
| Declared MCP servers (`bots.addDeclaredMcp`) | A setup session blocks on it. |
| SEP-2640 skills extension (`skill://` resource, `skills/list`, `skills/get`) | MCP clients load skills through the extension. |
| Team design skill for Tangow bots (`spawn_bot`) | A bot is asked to design a team. |
| Native mobile Connected apps row | Someone asks to revoke from the mobile app. |
| Read-only grants | Someone asks for a read-only integration. |
| "Changed via <client>" in bot activity | Users ask where a change came from. |
| OpenAPI / REST | A non-MCP integration needs it. oRPC's `OpenAPIHandler` adds it without a contract change. |

## Tests

Offline and deterministic:
- `/mcp` without a token returns `401` and the protected resource metadata; discovery documents resolve.
- `tools/list` returns exactly the v1 tools; `initialize` returns the instructions; the guide tool returns the skill file.
- `tools/call` for `create_bot`, `create_group`, `create_routine` against the router with a fake actor; validation errors come back as MCP errors.
- A grant for space A cannot read or write space B, including after the user is removed from A (strict membership, no fallback).
- A revoked grant is refused on the next call.

- Blocked `/oauth2/*` administration routes answer `404`.

Web e2e: authorize → space picker → consent → grant listed in Connected apps → revoke. Screenshots at desktop and phone width. No mobile capture: mobile is unchanged.

## Delivery

Feature branch `feature/agent-mcp-access`, draft PR to `main`, slices:

1. **OAuth provider**: `@better-auth/oauth-provider`, Prisma migration for its tables, metadata routes, space picker and consent pages.
2. **`/mcp` endpoint**: protected resource metadata, strict actor, the v1 tools, the team design skill, `docs/agent-access.md` (connecting Claude Code, Claude.ai and Claude desktop; the Claude.ai and desktop connectors need the instance reachable over public HTTPS, a localhost instance only works with CLI agents).
3. **Connected apps**: `oauthGrants` RPC, web/desktop settings section, `CHANGELOG.md` entry.

## Settled during review

- Grant lifetime: the plugin's default refresh token lifetime, no idle expiry in v1.
- No switch to turn `/mcp` off: without a consented grant there is no access, and dynamic client registration alone grants nothing.
