# Let external agents configure a space over MCP

## 1. Scope and vocabulary

Connect Claude Code, Claude.ai, Claude Desktop, Codex or Cursor to self-hosted Tangow. A person approves §5 tools for one space in a browser. Web and Electron share revocation settings. Mobile uses the web flow, with no native Expo changes.

Use [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), OAuth 2.1 with dynamic client registration (DCR), S256 PKCE, opaque tokens and stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). No hosted dependency, PATs, read-only grants, delete/archive tools, chat or run APIs, credential or connection management (including `bots.addDeclaredMcp`), REST, enable switch, Activity attribution or SEP-2640 discovery.

| Term | Meaning |
| --- | --- |
| O, A, R, W | O is the origin of `env.authUrl` (BETTER_AUTH_URL defaults to WEB_ORIGIN). A = O + `/api/auth`, R = O + `/mcp`, W = `env.webOrigin` without trailing slash. Never infer these from Host. |
| Tuple | Registered `OauthClient.clientId` (distinct from its row ID), user ID and space ID, stored as `clientId,userId,referenceId`. |
| Grant | One `OauthConsent` row for a tuple. A live grant is unexpired, has resources exactly `[R]` and covers every requested scope. |
| Eligible | Exact `SpaceMember(spaceId,userId)` with `Space.deletingAt = null`. Ignore the app's active space and space header throughout OAuth and MCP. |
| `ba_pl` | Provider-signed session ID marking completed space selection (§4.2). |
| Pin | The specific grant ID selected for code issuance. It prevents an old code from acquiring a replacement grant. |
| H(value) | SHA-256 of UTF-8 bytes, encoded as unpadded base64url, the provider's token digest. |

## 2. Routing and registration

Mount in Hono (`apps/api/src/app.ts`). Proxy exact `/mcp` and `/.well-known/*` to the API before SPA fallback in `infra/compose/Caddyfile.{prod,cloudflare.example}` and `apps/web/vite.config.ts` (dev and preview). Preserve headers, bodies and the outbound `/mcp/oauth/callback` web route.

### 2.1 Provider and discovery

In `packages/auth/src/index.ts`, add [@better-auth/oauth-provider 1.7.20](https://www.npmjs.com/package/@better-auth/oauth-provider/v/1.7.20) alongside `bearer()` and `organization()`. Use these options in `createAuth`.

```ts
const codeExpiresIn = 600 // seconds
const scopes = ["tangow:configure", "offline_access"]
const grantTypes = ["authorization_code", "refresh_token"]
oauthProvider({
  scopes, grantTypes, codeExpiresIn, resources: [R], enforcePerClientResources: false,
  disableJwtPlugin: true, storeTokens: "hashed", storeClientSecret: "encrypted",
  allowDynamicClientRegistration: true, allowUnauthenticatedClientRegistration: true,
  clientRegistrationRequirePKCE: true, clientRegistrationDefaultApplicationType: "infer",
  loginPage: W + "/sign-in", consentPage: W + "/oauth/consent",
  postLogin: { page: W + "/oauth/space", shouldRedirect, consentReferenceId },
  customTokenResponseFields
})
```

Set Better Auth's `onAPIError.errorURL` to W + `/oauth/error` for OAuth errors. Keep default throttling (enabled in production, per 60 seconds, 5 register, 30 authorize, 20 token, 30 revoke). No JWT, device flow, client discovery or token prefixes.

Return 200 JSON for these GETs only under discovery.

- `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` return `{resource:R, authorization_servers:[A], bearer_methods_supported:["header"], scopes_supported:scopes}`.
- `/.well-known/oauth-authorization-server/api/auth` projects `oauthProviderAuthServerMetadata(auth)` to these fields only, avoiding unsupported provider features.

```ts
({
  issuer: A, authorization_endpoint: A + "/oauth2/authorize",
  registration_endpoint: A + "/oauth2/register", token_endpoint: A + "/oauth2/token",
  revocation_endpoint: A + "/oauth2/revoke", response_types_supported: ["code"],
  response_modes_supported: ["query"], code_challenge_methods_supported: ["S256"],
  scopes_supported: scopes, grant_types_supported: grantTypes,
  authorization_response_iss_parameter_supported: true,
  token_endpoint_auth_methods_supported: methods, revocation_endpoint_auth_methods_supported: methods
})
```

`methods` lists §2.3’s three authentication methods.

### 2.2 Mount boundaries

Extend `isBlockedAuthPath` after stripping exactly `/api/auth` and normalizing like Better Auth. Preserve the organization block. Under `/oauth2` allow only GET authorize and POST register, continue, consent, token and revoke. Block `/admin/oauth2`, `/jwks` and `/.well-known/*` under A, including `oauth-authorization-server` and `openid-configuration`. Reject encoded, duplicate-slash and trailing-slash aliases. Mount §4.2 helpers separately. All failures use §7.

Keep CORS and OPTIONS. On authorize, helper GET and R check any supplied Origin against API trusted origins. Require trusted Origin on cookie mutations including OAuth sign-in. Strip Authorization before session lookup and dispatch only on authorize, OAuth sign-in, §4.2 helpers, Continue and consent. Register, token and revoke accept clients without Origin and strip cookies. Preserve HTTP Basic on token and revoke, and ordinary auth and RPC behavior. Never log queries, codes, credentials, tokens or bodies.

### 2.3 POST A/oauth2/register

Accept unauthenticated JSON. The provider validates required nonempty `redirect_uris` (absolute, no credentials or fragments). Web requires non-loopback HTTPS. Native also accepts exact HTTP loopback or provider-approved private schemes. Infer native from a private scheme or HTTP loopback, otherwise web, unless `application_type` is explicit.

- Default `token_endpoint_auth_method` to `client_secret_basic`. Also support `client_secret_post` and public `none`. Default absent `grant_types` to both §2.1 grants for older clients. Explicit lists must include authorization code and contain only supported grants. Accept only `response_types:["code"]` (also the default).
- Validate optional space-separated `scope` against §2.1. DCR stores and returns both scopes as the ceiling. Authorization selects actual rights.
- Optional metadata is nonblank `client_name`, `client_uri`, `logo_uri`, `contacts`, `tos_uri`, `policy_uri`, `software_id`, `software_version`, `software_statement`.
- Reject `jwks`, `jwks_uri`, `backchannel_logout_uri`, `backchannel_logout_session_required`, `post_logout_redirect_uris`, `skip_consent`, `subject_type` and `resources` on presence. If supplied, require `dpop_bound_access_tokens:false` and `require_pkce:true`. Ignore remaining extensions and server-owned fields to tolerate extra metadata without enabling remote fetches or callbacks.
- Persist a fresh `OauthClient` with provider-generated ID, unique `clientId`, timestamps, encrypted confidential secret with no expiry, `scopes`, `redirectUris`, `grantTypes`, `responseTypes`, `applicationType`, `tokenEndpointAuthMethod` and supplied descriptive fields (respectively `name,uri,icon,contacts,tos,policy,softwareId,softwareVersion,softwareStatement`). Leave owner, discovery ID, resource links and consent unset. Absent `requirePKCE` means required.
- Return 201 no-store JSON with `client_id,client_id_issued_at` (Unix seconds), `redirect_uris,application_type,grant_types,response_types,token_endpoint_auth_method`, space-joined `scope`, supplied descriptive metadata, `disabled:false,dpop_bound_access_tokens:false`. Only confidential clients receive `client_secret,client_secret_expires_at:0`. Omit everything else.

## 3. Database invariants

Generate the configured provider schema for PostgreSQL, update `packages/db/prisma/schema.prisma`, add a migration and regenerate Prisma. Preserve provider fields, JSON, list columns, indexes and unique token hashes. Models are `OauthClient`, `OauthResource`, `OauthClientResource`, `OauthRefreshToken`, `OauthAccessToken`, `OauthConsent` and `OauthClientAssertion`. The plugin seeds R. Existing outbound MCP data stays separate.

- **Grant.** Make all tuple columns NOT NULL and jointly unique. Reference `SpaceMember(spaceId,userId)` from `(referenceId,userId)` ON DELETE CASCADE. Member or space deletion thus removes grants. Better Auth generates `OauthConsent.id` on insert. Keep it through live updates and explicit reapproval. After deletion the next approval gets a new ID. Add nullable `lastUsedAt` and `expiresAt NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '30 days')`. Each refresh token lasts 2,592,000 seconds, matching the initial grant duration. No idle timeout.
- **Selection.** `McpOAuthSelection` has primary key `(sessionId,requestKey)`, session delete cascade, required `spaceId,expiresAt` and nullable `decisionAt`. Keep choices immutable so two tabs cannot redirect one approval to another space.
- **Issuance.** `McpOAuthCode(id PRIMARY KEY,grantId NOT NULL)` references the grant ID. Index `grantId`. Both token tables' indexed `authorizationCodeId` reference the binding ID. Cascade deletes on these three links. Both token tables have a nullable JSON `confirmation` column for sender key binding and nullable session FKs with SET NULL. Client FKs target `clientId`. There is **no FK to Verification**. Its nonunique `identifier` shares a digest with the binding, but exchange consumes the verification while descendants still need the binding.

## 4. One authorization, end to end

In `packages/auth/src/mcp-oauth.ts` wrap each `auth.handler` dispatch in a fresh Node `AsyncLocalStorage.run` store for selection, pin and token input digest. Selection and reference hooks read `(await getOAuthProviderState())?.query`. Throw typed Better Auth `APIError` at each specified refusal before generic error handling.

### 4.1 Authorize and sign in

GET `A/oauth2/authorize` requires `response_type=code`, `client_id`, `redirect_uri`, `code_challenge` and `code_challenge_method=S256`. Optional fields are nonempty `state`, `resource`, `scope` and single `prompt=consent|none`. Before signing inspect decoded occurrences with `URLSearchParams.getAll`.

1. Default absent resource to R and absent scope to both §2.1 scopes. Require one resource equal to R and one scope parameter. Split scope on ASCII spaces, discard empty pieces, deduplicate and sort ASCII ascending. Require `tangow:configure`, allow only `offline_access` alongside it. Forward space-joined. Mount failures use JSON because no callback is verified yet.
2. Reject duplicates, empty state, unsupported prompts, `dpop_jkt` and reserved `sig,exp,ba_iat,ba_param,ba_pl`. Forward only listed inputs. The provider verifies client, callback (including loopback ports), response type, scopes, resource policy and PKCE parameters. Navigation uses 302. Verified callbacks carry code or error, supplied state and `iss=A`.
3. Without a session the provider redirects to login. In `AuthPage` send the signed search string without `?` as `oauth_query` with email/password sign-in, the only configured method. The provider resumes authorize after setting the session cookie. Follow `200 {redirect:true,url}` before ordinary `App.tsx` navigation. Keep existing sign-in errors and verification policy. Sign-up, reset and verification run separately to keep queries out of email. Sign in from the original tab or restart if lost or expired.

### 4.2 Choose the space

Compute `requestKey = H(JSON.stringify([client_id, redirect_uri, code_challenge, state ?? null, sortedScopes, R]))`. Use decoded values, the received verified callback including its actual port, and §4.1's array of scope strings. Use the same normalization on hook scopes and signed queries. Exclude prompt and signing fields so re-signing or removing consent preserves the key.

**Selection rule.** On either automatic or manual insert require an eligible space. Set `expiresAt` once from the verified query’s `exp` (Unix seconds, retained in request-local state before the provider strips it), or now + `codeExpiresIn` seconds (§2.1) if no signed query exists yet. Retries and re-signing never extend it. Every read or claim requires a matching session/key, unexpired row and still-eligible space. Only §4.3’s claiming request may read a non-null `decisionAt`.

1. On fresh authorize clear expired selections for the session. `postLogin.shouldRedirect` reuses a valid selection and rejects an invalid one. With no choice and exactly one eligible space, save it automatically. Both paths return false and proceed inline to §4.3 without Continue, including after sign-in. Otherwise return true for the zero/multiple-space picker. Never trust `isContinuation` alone.
2. For loads, saves, Continue and decisions require the cookie session, active client and `verifyOAuthQueryParams(oauth_query, authSecret)` including expiry. Before provider dispatch require **absent** `ba_pl` for picker, save and Continue. For consent GET and POST require **exactly one** `ba_pl` matching session ID and a valid selection. Allow `oauth_query` in request bodies only for these POSTs and email sign-in (no `ba_pl` on sign-in).
3. GET `A/mcp/authorization?step=space|consent&oauth_query=…` (encode the entire signed string as one value) returns `200 {clientName,spaces:[{id,name}],selectedSpaceId:string|null}` using the registered name. Picker returns all eligible spaces sorted by name then ID (C collation for deterministic order), with saved ID or null. Consent returns only the chosen space and ID.
4. POST `{oauth_query,spaceId}` to `A/mcp/authorization/space`. Apply the selection rule above. Same-space retries succeed. Reject changes. After `200 {ok:true}` the picker POSTs `{postLogin:true,oauth_query}` to `A/oauth2/continue`. Continue requires a valid selection. Continue and consent forward only listed JSON fields and return §4.1’s redirect object.

### 4.3 Consent

1. `prompt=consent` opens consent directly after selection. Otherwise the provider calls `postLogin.consentReferenceId({user,session,scopes})` before lookup. Every invocation applies §4.2’s selection rule and returns the space ID or fails closed. Delete expired consent for this tuple by ID only where `expiresAt <= now`. Lazy deletion suffices because every use checks expiry.
2. Clear any previous pin, then pin the live grant ID if present. Covering consent skips the page because narrower access needs no extra approval. Otherwise the provider signs the consent redirect. Silent requests use §7.
3. Render §8 from the consent GET. POST `{accept:boolean,oauth_query}` to `A/oauth2/consent`. Before forwarding **either** decision, atomically set `decisionAt` to now where `decisionAt IS NULL` and §4.2’s selection rule holds. Require exactly one updated row. Record the claim in request-local state so only this POST can finish with a decided selection. Deny returns the callback with `access_denied`, preserving existing grants. Closing makes no decision.
4. On Allow the provider invokes the reference hook, finds the tuple, then inserts consent or replaces scopes and resources in place. Handle write conflicts per §7. The provider removes the consent prompt and reruns authorize. The resumed reference lookup sees the generated ID even on first approval and supplies §4.4’s final pin.

### 4.4 Issue the code

The provider issues a code valid for `codeExpiresIn` seconds (§2.1). In `databaseHooks.verification.create.before` inspect JSON values tagged `type:"authorization_code"` only. Require the final pin and compare `query.client_id`, `userId`, `referenceId`, `sessionId`, scopes, request key and `resource:[R]` to the approved context. Throw on failure, since returning false merely skips the insert. Leave password resets and other verifications alone.

Use a Prisma query extension on `prismaAdapter`’s client for §§4.3–4.5 creates, mapping database errors per §7. For this verification use the unextended client’s interactive transaction. Recheck the live pin by ID and tuple, insert `McpOAuthCode(id=identifier,grantId=pin)`, then return `tx.verification.create(args)`. Roll back both on failure. Only release the code after commit. The provider consumes by `identifier=H(code)` and copies that digest to `authorizationCodeId` on both token types and all rotations.

### 4.5 Exchange or refresh

POST `A/oauth2/token` as form data with registered authentication (public client ID, Basic or ID and secret in form). Apply §4.1 to explicit resource and refresh scope, otherwise inherit authorization. Reject DPoP headers and code-exchange scope (the provider ignores it) as malformed requests. Store H(code) or H(refresh_token) without lookup.

1. **Code.** Require `grant_type=authorization_code`, `code`, `redirect_uri` and `code_verifier`. The provider authenticates the client, consumes Verification, checks client binding, callback, resource and scopes, then PKCE, user and issuing session. A wrong verifier spends the code. A second exchange can invalidate tokens issued for that code.
2. **Refresh.** Require `grant_type=refresh_token` and `refresh_token`. The provider authenticates the client, finds the row by digest, checks ownership, expiry, resource and scope subset, handles replay, then loads the user. Reuse interval is zero. Authenticated replay can invalidate **all refresh families and linked access tokens for this client and user across spaces**. Consent survives.
3. **Common gate.** In `customTokenResponseFields`, after validation and before rotation or issuance, load the binding by code digest or via `OauthRefreshToken.token` and its `authorizationCodeId`. Require an active refresh row on refresh. Apply §4.6’s identity checks to `verificationValue` or the refresh row, hook user and effective scopes. Return `{}` on success. This ordering avoids revealing grant state before authentication.
4. **Writes.** The provider marks the previous refresh revoked, inserts any new refresh, then access with optional `refreshId`. Wrap `tx.oauthRefreshToken.create(args)` and grant extension in a new transaction using §4.4’s extension. Follow the returned row’s `authorizationCodeId` to the same live grant and set `expiresAt=GREATEST(expiresAt,newRefresh.expiresAt)`. Require one matched row. This covers initial and rotated tokens without guessing by timestamp. Roll back both writes on failure and withhold tokens. Earlier consumption or rotation stands. Restart authorization if needed.
5. **Response.** Return 200 no-store JSON with `access_token,token_type:"Bearer",expires_in,expires_at,scope` (Unix seconds, space-separated scopes) and `refresh_token` on issuance or rotation (refresh lifetime in §3). Access lasts 3,600 seconds. Initial `offline_access` triggers issuance even with code-only registration because 1.7.20 implicitly permits refresh. Prior or requested offline scope triggers rotation. A narrowed replacement carries only its new scopes.

### 4.6 Admit each request to R

1. After §2.2 require one `Authorization: Bearer <token>`. Look up `OauthAccessToken.token=H(token)`. Require unexpired and `revoked=null`. Ignore cookies and app bearer conversion. Keep `sessionHeaders` on app routes only. MCP credentials cannot open an app session.
2. **Identity checks shared with §4.5.** Require a nonempty code binding, exact non-null tuple on source and linked live grant, enabled client, exact eligibility and resource array `[R]` (`resources` on tokens, `resource` on verification). For token rows follow `authorizationCodeId` and require null `confirmation`. Reject absent users, messaging identities (`isMessagingEmail` matches trimmed lowercased addresses ending in `@messaging.invalid`) and unverified users when `resolveSignupPolicy` returns a nonempty allowlist. Check `tangow:configure` after identity checks, including on initialize and list.
3. Build `Actor={userId,spaceId,email,isDeploymentOwner}` from that membership's user. Set owner only for `DeploymentSettings["default"].ownerUserId === userId`. Never use `requireMembership` here because it can fall back to another space. Ownership grants no exception. An admitted request may finish after removal. Recheck on the next request.
4. For POST use `requestBodyLimit(MAX_RPC_REQUEST_BYTES)` before parsing. Create a fresh `McpServer({name:"tangow",version:apiVersion},{instructions})` (`apiVersion` from `apps/api/package.json`, §8 text) and `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})`. Register §5, connect and call `handleRequest`. Leave media types, protocol negotiation through `2025-11-25`, envelopes and JSON-RPC to the SDK. No SSE, replay or persistent session. Close on completion or abort.
5. On 200 JSON or 202 empty notification acceptance, including discovery and tool errors, advance `lastUsedAt` monotonically by admitted grant ID. Ignore missing rows and timestamp failures so accounting cannot change a response.

## 5. Tools and guide

Add `@modelcontextprotocol/sdk@1.30.0` to `apps/api`. The **tool adapter** is the MCP callback that uses `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server` with the existing `createRouter`, projects its result and translates errors (§7). This keeps authorization, validation and side effects in the same procedures as the app. Omit optional titles and annotations to avoid promising replay safety.

### 5.1 Schemas and results

Use the complete named schemas below from `packages/contracts/src/{domain,rpc}.ts`. In `rpc.ts` export the existing `botId` object (`{botId: Id}`) as `ListRoutinesInput`. Export the inline routine update and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput` in `rpc.ts`. Only the latter's RPC declaration wraps it in `.optional()`. Use `z.object({})` for empty input. Normalize omitted `tools/call` arguments to `{}` before SDK validation via transport `parsedBody`, leaving explicit invalid values untouched.

SDK `McpServer.registerTool` accepts `ZodRawShapeCompat | AnySchema`. Tangow uses Zod 4.6.2. Refined objects remain objects, unlike Zod 3 effects. Pass the original objects as `inputSchema` so SDK discovery sees their fields and `safeParseAsync` runs refinements. Never flatten to `.shape` or reconstruct from JSON Schema.

Except for the guide, derive `outputSchema` as `z.object({result: projectedDto})`. Return `structuredContent:{result:value}` plus one text item with its JSON serialization. Lists use arrays, empty as `[]`. Parse all bot and group results with `McpBotSchema = BotSchema.omit({preview:true})` and `McpGroupSchema = GroupSchema.omit({preview:true})` before serialization because conversation text exceeds configuration access. Existing procedures may compute previews and check credentials internally. The adapter adds no thread, message, connection or credential reads.

### 5.2 Complete inventory

Fields in parentheses are optional. No tool changes the actor's space.

| Tool → procedure | Input | Result and behavior |
| --- | --- | --- |
| `list_bots` → `bots.list` | Empty | McpBotSchema[] for active owned and shared bots. Includes owned instructions. No separate get since it adds no fields. |
| `create_bot` → `bots.create` | CreateBotInput · name (title, description, instructions up to 20,000 characters, notifyOnFinish, color, computerMode, spawnKey) | McpBotSchema and implicit thread creation. Computer mode team or dedicated is creation-only. Only this tool supports create replay. Replaying a 1–120 character key for this user and space returns the active bot unchanged. Archived holders free the key. |
| `update_bot` → `bots.update` | UpdateBotInput · botId (name, title, description, instructions, notifyOnFinish, color, shapeSeed, avatarCharacter, memoryScope, sectionId, voiceId, autoSpeak, chattyReplies, modelProvider, modelId, thinkingLevel, teamChatAmbientEnabled, teamChatRules) | McpBotSchema, owned active only. Set or clear both model fields together. Selecting an existing connected model is configuration. No provider credentials are written. No default model is required to configure a bot. |
| `list_groups` → `groups.list` | Empty | McpGroupSchema[] for active groups the actor participates in with an active bot, including people, bots, lead and canManage. |
| `create_group` → `groups.create` | CreateGroupInput · name, botIds (description, userIds) | McpGroupSchema. Creates a thread. Creator included, 1–6 distinct usable bots, distinct space members. |
| `update_group` → `groups.update` | UpdateGroupInput · groupId (name, description, botIds, userIds, leadBotId, pinned, sectionId) | McpGroupSchema only. Participants may change personal pin/section, creator manages shared fields. Arrays replace lists. Removal can cancel runs and disables removed people's routines posting here. Router handles cancellations, omitting run IDs. |
| `list_routines` → `routines.list` | ListRoutinesInput · botId | RoutineSchema[] with schedule, triggers and run metadata for one owned active bot. Internal routines excluded. |
| `create_routine` → `routines.create` | CreateRoutineInput · botId, name, prompt (crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval) | RoutineSchema. Defaults inactive, UTC, notifications and triggers off, approval on. Require schedule or trigger. Router validates cron/timezone, records the event and queues eligible schedules. A one-shot requires `crons:["@once"]` alone and inactive creation. Only update accepts `runAt`. |
| `update_routine` → `routines.update` | UpdateRoutineInput · routineId (all creation fields except botId, plus ISO `runAt`) | RoutineSchema. Own non-internal routine on owned active bot. Router alone checks resulting schedule and never-run one-shot timing, reschedules and treats replaced prompt as owner-edited. No trigger secrets. |
| `list_agent_skills` → `agentSkills.list` | ListAgentSkillsInput · (botId) | AgentSkillCatalogEntrySchema[] with ID, name, description, source, readOnly, availability and visibleBotIds. Bot filter follows runtime visibility. No bodies. |
| `create_agent_skill` → `agentSkills.create` | CreateAgentSkillInput · (content, name, description, body) | AgentSkillSchema including content and timestamps. Require complete SKILL.md or name and description. Taken name conflicts. |
| `update_agent_skill` → `agentSkills.update` | UpdateAgentSkillInput · skillId and at least one creation field | AgentSkillSchema. Only editable user skills. On both writes nonblank content is the whole file and wins over all parts. Otherwise body is Markdown below frontmatter. Preserve omitted parts on update. |
| `get_team_design_guide` | Empty, no RPC | One text item with §5.3's exact UTF-8 file contents, no structured output. |

Shared bots use the viewer's thread, status and unread state. Preserve id, spaceId, name, color, shapeSeed, avatarCharacter, createdAt and updatedAt. Set title, description, instructions and teamChatRules to empty strings, computerMode to team, isOwner, notifyOnFinish, autoSpeak, chattyReplies, teamChatAmbientEnabled and webhookConfigured to false, and sectionId, archivedAt, parentBotId, memoryScope, voiceId, modelProvider, modelId, thinkingLevel and spawnKey to null.

### 5.3 Team design guide

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the MCP module URL at startup. The API image copies source and runs tsx. Fail startup if missing. Keep it outside `skills/agent` with no managed catalog registration because only external agents need it.

Keep the English guide within 400 words to limit per-call context. Use YAML frontmatter with `name: team-design` and §8's description. Wording beyond §8 is editorial. Test byte parity against the shipped file to avoid a second copy. Teach this sequence.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility with Role, Outcome, Inputs, Definition of done and Escalation. Use routines for schedules or supported events and groups for coordination.
3. Obtain approval before writes. Use a stable spawnKey per bot (§5.2, `create_bot`). Never automatically replay writes. Read back before retrying ambiguous writes.
4. Summarize changes. Hand model setup, connector sign-in and secret entry back to the person in Tangow (§8). Never ask for secrets.

## 6. Ending access

- **Session.** Browser expiry and sign-out preserve grants. On logout the provider revokes session-bound access tokens and refresh tokens lacking offline access. Surviving offline refresh tokens work without a session. Unexchanged codes still require the issuing session.
- **Token.** POST `A/oauth2/revoke` with §4.5 authentication, form `token` and optional `token_type_hint` per [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html). Delete an access row or revoke a refresh row and delete linked access tokens. Before dispatch compare the normalized token digest’s refresh owner with the submitted client ID (Basic or form). Substitute a guaranteed non-token for a known foreign refresh token, preserving authentication, because the provider handles already-revoked rows before checking ownership. Return 200 empty even for unknown or foreign tokens.
- **Grant.** Add `oauthGrants` to `appContract` and `authed` in `apps/api/src/router.ts`, app session only. `list()` returns `{id,clientName,spaceId,spaceName,lastUsedAt:string|null}[]` for the actor user's unexpired grants on eligible spaces across the account. One row per ID, ordered by last use descending (null last), then client name, space name and ID ascending. Re-registration creates an independent identity even with identical metadata.
- `revoke({grantId:Id})` deletes by ID and actor user ID, cascading per §3. Return `{ok:true}` even for absent or foreign IDs. No owner override. Preserve sibling grants **and their tokens** on this path. §4.5 replay is a separate provider action.

## 7. Errors

OAuth JSON is `{error,error_description?}`. Callback and local redirects use §4.1's navigation or JSON redirect channel. For R, **B** means `WWW-Authenticate: Bearer resource_metadata="<O>/.well-known/oauth-protected-resource/mcp"`. Append parameters with comma and space per [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750.html). HTTP refusals have no tool result or identifying detail.

| Condition | Response |
| --- | --- |
| Blocked path or method under A, unknown discovery | 404, existing blocked-auth body under A |
| §2.2 Origin check fails | 403, no challenge |
| Provider rate limit | 429, preserve provider retry headers |
| DCR callback invalid or absent / unsupported scope / other invalid metadata or method | 400 JSON `invalid_redirect_uri` / `invalid_scope` / `invalid_client_metadata` |
| §4.1 mount resource empty, repeated or wrong / scope empty, repeated, unsupported or missing configure / other malformed input, DPoP or reserved fields | 400 JSON `invalid_target` / `invalid_scope` / `invalid_request` respectively, including browser navigation. No redirect. |
| Provider cannot verify client or callback | Local error page only |
| Verified callback, bad PKCE or request / unsupported response type / provider scope or resource rejection | Callback `invalid_request` / `unsupported_response_type` / `invalid_scope` or `invalid_target` |
| `prompt=none` needs login / picker / consent | Callback `login_required` / `interaction_required` / `consent_required`, no UI |
| Invalid or expired signature / no required browser session | 400 `invalid_signature` / 401 `unauthorized` |
| Browser phase mismatch, missing, stale or changed choice, lost eligibility, duplicate decision, missing or mismatched pin, tuple P2002 at `oauthConsent.create` or P2003 on `McpOAuthCode.grantId` at code creation | 409 `invalid_request`, no code. For top-level navigation redirect to local error instead. |
| Failed client authentication at token or revoke | `invalid_client`, 401 with `WWW-Authenticate: Basic` for HTTP Basic, otherwise 400 (missing revoke credentials use provider 401) |
| Unsupported grant type / malformed token or revoke request / scope expansion | 400 `unsupported_grant_type` / `invalid_request` / `invalid_scope` |
| Invalid, expired, consumed or replayed credential, wrong verifier or callback, missing user, §4.5 gate refusal, zero-row extension or P2003 on `authorizationCodeId` at either token insert | 400 `invalid_grant`. Normalize provider `invalid_user`. Missing or expired issuing session instead yields 400 `invalid_request`. |
| Database unavailable or extension write failure | 503 generic, no fallback or credentials. Never recast unrelated database faults as invalid grants. |
| R missing credential / malformed, unknown, revoked, expired or failing identity checks | 401 B alone / 401 B plus `error="invalid_token"` |
| R otherwise valid but missing configure scope | 403 B plus `error="insufficient_scope", scope="tangow:configure"`. Test defensively even though issuance prevents it. |
| R authenticated GET or DELETE / POST exceeding §4.6’s body limit | 405 `Allow: POST` / 413 |
| Unsupported MCP method or malformed envelope / unknown tool or SDK input rejection | SDK protocol error / SDK `isError:true` with validation text only, no RPC |
| Tool adapter catches oRPC error | Map FORBIDDEN and hidden-resource IsolationError to NOT_FOUND so neither the code nor the text reveals a hidden target. Map RPC input validation to BAD_REQUEST. Preserve codes listed in §8 and map all others to INTERNAL_SERVER_ERROR. |

Adapter errors return `isError:true`, `structuredContent:{code,message}` and one identical text item. Use only §8 strings to avoid leaking exception details. Log unexpected failures server-side by tool name without payloads, private URLs or credentials.

## 8. Screens and copy

In `apps/web/src/App.tsx` put the OAuth pages outside the signed-in shell. Set `Referrer-Policy: no-referrer` on their documents and sign-in to keep queries private. Follow only server-returned destinations. Use `onboarding-screen.tsx`, Quiet tokens from `docs/design-system.md` and existing Button, OptionTile, SettingRow, AlertDialog and Shimmer primitives.

In `settings-sections.ts` and `SettingsOverlay.tsx` add `connected-apps` after Providers in Settings → Account and the command palette. Use Lucide Plug to identify integrations. Format ISO last use via `Intl.DateTimeFormat(appLocale,{dateStyle:"medium",timeStyle:"short"})` in the device zone for recognizable local times. Escape client and space names as plain text. No remote logos. Extract English UI strings with `pnpm --filter @tangow/web intl:extract` and use the existing English fallback pending translations. Protocol and guide text stay English.

Show a skeleton while loading, disable controls while submitting, focus the heading on entry and announce and focus inline errors. Return focus to the row or list after confirmation.

| Context | Exact text and interaction |
| --- | --- |
| Picker | “Choose a space” · space names only, initially unselected unless already saved · “Continue” |
| No choices | “You don’t have access to a space.” No action. |
| Consent | “Allow {clientName} to configure {spaceName}?” · “Can read, create, and update bots, groups, routines, and skills.” · “Deny” · “Allow” |
| Blank or missing client name | “Unnamed app” everywhere |
| Terminal browser failure | “Start again from your connected app.” Hide actions on local error, invalid/expired link, 401, 403, 409, unusable abandoned return or ambiguous Continue/decision response. Restart avoids double approval. |
| Recoverable network or 5xx failure | “Couldn’t reach Tangow.” · “Retry” only for loading or repeating the identical space save |
| Navigation and panel | “Connected apps” · client, space, last use or “Never used” · “Revoke” with accessible name “Revoke access for {clientName} in {spaceName}” |
| Empty or load failure | “No connected apps.” or “Couldn’t load connected apps.” · “Retry” |
| Confirmation | “Revoke access for {clientName} in {spaceName}?” · “Cancel” · “Revoke”. Refresh without toast on success. On failure retain row and dialog, show “Couldn’t revoke access.” and allow retry. |
| Initialize / guide tool / frontmatter description | “Read the team design guide before creating bots or groups.” / “Read the Tangow team design guide.” / “Design a Tangow team and configure it with the person’s approval.” |
| Other tools | “List {plural}.” · “Create a {singular}.” · “Update a {singular}.” Use bot, group, routine, skill and regular plurals. Exception “List routines for a bot.” |
| BAD_REQUEST | “Invalid request.” Only for `bots.update` with exact `MODEL_PROVIDER_NOT_CONNECTED_MESSAGE` use “Connect that model provider in Tangow, then retry.” |
| NOT_FOUND | “Resource not found” |
| CONFLICT / UNAUTHORIZED / TOO_MANY_REQUESTS | “Configuration conflict.” / “Authorization required.” / “Too many requests. Try again later.” |
| INTERNAL_SERVER_ERROR | “Tangow couldn’t complete the request.” |
| Guide hand-off | “Connect a model in Tangow before running the bot.” / “Sign in to the connection in Tangow before running the routine.” |

## 9. Acceptance and delivery

Automate offline with fake data.

1. Exercise §§2 and 7 over HTTP, including alias and credential isolation, trusted and absent origins, challenges, unsupported authentication and rejection of non-null token `confirmation` (§4.6). Inspect both Caddy route blocks for exact match and order, resolve both Vite proxy maps and test paths against a local stub. Keep outbound callback routing intact.
2. Run §4 against the pinned provider with public loopback and confidential HTTPS clients. Cover sign-in and existing cookie, zero/one/many spaces, explicit and silent prompts, approval, denial, state/issuer, invalid redirect, PKCE, normalization, tampering, direct Continue/consent, account change, separate challenges in two tabs, concurrent Allow and re-registration.
3. On PostgreSQL test migration, constraints, fixed-clock expiry, pin failure and rollback, single use, rotation, extension failure, authenticated cross-space replay, logout, both revocations, foreign clients and users, stale code or refresh after reapproval, membership removal and re-addition, space/user deletion, settings ordering and last use. Verify next-request refusal after revoke even on an initialized connection.
4. Use local SDK clients, real router, seeded spaces and fake event/job/model adapters. Assert exact inventory, descriptions, guide, inputs, refinements, output schemas and errors. Exercise bot replay, group ownership, routine filtering, skill precedence and editability, foreign IDs, hidden instruction and preview sentinels, unknown names and model hand-off.
5. Playwright covers authorization through revoke, denial and automatic selection. Capture picker, consent and settings at desktop and 390×844 via `captureScreenshot`. Run test-audit on changed tests and `pnpm test:e2e:affected` before pushing. No local Electron suite or native changes.

Keep the feature PR to main in draft with the repository’s Sub-PRs checklist until all three slices work together, including revocation.

1. Provider, migration, discovery and browser UI.
2. Guarded MCP, tools, guide and setup docs.
3. Grant RPC, settings, end-to-end coverage and one CHANGELOG entry under Unreleased → merge date → Added. Use the copy below. §8 defines the permissions shown at approval.

Create `docs/agent-access.md` in slice 2. For each §1 client give the exact command, config or menu path to add R, DCR choice (Claude’s “Automatic registration (DCR)”), login, space selection, approval, verification via list_bots, reconnect and revoke. Document HTTP loopback for local CLIs and [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) using public HTTPS on port 443 through Anthropic's cloud. Verify those instructions manually with disposable registrations at release. External services stay outside merge checks.

> **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in Connected apps on web or desktop. See [agent access](docs/agent-access.md) for setup.
