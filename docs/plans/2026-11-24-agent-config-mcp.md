# Let external agents configure a space over MCP

## 1. Scope and vocabulary

Connect Claude Code, Claude.ai, Claude Desktop, Codex or Cursor to self-hosted Tangow. A person approves §5 tools for one space in a browser. Web and Electron share revocation settings. Mobile browsers support approval and revocation. No Expo changes.

Use [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), OAuth 2.1 with dynamic client registration (DCR), S256 PKCE, opaque tokens and stateless [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). No hosted dependency, PATs, read-only grants, delete/archive tools, chat or run APIs, REST, enable switch, Activity attribution or SEP-2640 discovery.

**Access limits.** Tools cannot manage credentials or connections (including `bots.addDeclaredMcp`). The MCP adapter adds no credential, connection, thread or message reads and exposes no secret fields or conversation text. Agents must never request secrets. Leave secret entry to the person in Tangow.

| Term | Meaning |
| --- | --- |
| O, A, R, W | O is the origin of `env.authUrl` (BETTER_AUTH_URL defaults to WEB_ORIGIN). A = O + `/api/auth`, R = O + `/mcp`, W = `env.webOrigin` without trailing slash. Never infer these from Host. |
| Tuple | Registered `OauthClient.clientId` (distinct from its row ID), user ID and space ID, stored as `clientId,userId,referenceId`. |
| Grant | One `OauthConsent` row for a tuple. A live grant is unexpired with `resources=[R]`. It covers a scope set if it contains every member. |
| Eligible | Exact `SpaceMember(spaceId,userId)` with `Space.deletingAt = null`. Ignore the app's active space and space header throughout OAuth and MCP. |
| `ba_pl` | Provider-signed session ID marking completed space selection. |
| Pin | The specific grant ID selected for code issuance. It prevents an old code from acquiring a replacement grant. |
| H(value) | SHA-256 of UTF-8 bytes, encoded as unpadded base64url, the provider's token digest. |

## 2. Routing and registration

Mount in Hono (`apps/api/src/app.ts`). Proxy exact `/mcp` and only OAuth discovery paths (`/.well-known/oauth-*`, `/.well-known/openid-configuration*`) to the API before SPA fallback in `infra/compose/Caddyfile.{prod,cloudflare.example}` and `apps/web/vite.config.ts` (dev and preview). Preserve headers, bodies, unrelated well-known files and the outbound `/mcp/oauth/callback` web route.

### 2.1 Provider and discovery

In `packages/auth/src/index.ts`, add [@better-auth/oauth-provider 1.7.20](https://www.npmjs.com/package/@better-auth/oauth-provider/v/1.7.20) alongside `bearer()` and `organization()`. Use these options in `createAuth`.

```ts
// Seconds. The provider also uses codeExpiresIn for signed queries.
const codeExpiresIn = 600
const selectionLifetime = codeExpiresIn
const refreshTokenExpiresIn = 2_592_000
const methods = ["none", "client_secret_basic", "client_secret_post"]
const scopes = ["tangow:configure", "offline_access"]
const grantTypes = ["authorization_code", "refresh_token"]
oauthProvider({
  scopes, grantTypes, codeExpiresIn, resources: [R], enforcePerClientResources: false,
  accessTokenExpiresIn: 3_600, refreshTokenExpiresIn, refreshTokenReuseInterval: 0,
  disableJwtPlugin: true, storeTokens: "hashed", storeClientSecret: "encrypted",
  allowDynamicClientRegistration: true, allowUnauthenticatedClientRegistration: true,
  clientRegistrationRequirePKCE: true, clientRegistrationDefaultApplicationType: "infer",
  loginPage: W + "/sign-in", consentPage: W + "/oauth/consent",
  postLogin: { page: W + "/oauth/space", shouldRedirect, consentReferenceId },
  customTokenResponseFields
})
```

Set Better Auth's `onAPIError.errorURL` to W + `/oauth/error` for OAuth errors. Keep production throttling per minute (5 register, 30 authorize, 20 token, 30 revoke). Exceeding it returns 429 with provider retry headers. No device flow, client discovery or token prefixes.

Discovery GETs return 200 JSON below. Other OAuth or OpenID discovery paths outside A return empty 404.

- `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` return `{resource:R, authorization_servers:[A], bearer_methods_supported:["header"], scopes_supported:scopes}`.
- `/.well-known/oauth-authorization-server/api/auth` projects `oauthProviderAuthServerMetadata(auth)` to these fields only. Advertise only modes clients can request for the supported `code` flow. The provider’s error transport for rejected response types (§4.1) is not a selectable mode.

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

### 2.2 Mount boundaries

In Hono apply body limits and existing credentialed CORS, then mount Tangow’s `A/mcp/authorization` and `A/mcp/authorization/space` before the Better Auth catch-all. Keep ordinary auth and RPC behavior. Never log queries, codes, credentials, tokens or bodies.

- These OAuth and MCP routes, including discovery, accept absent Origin except cookie mutations, which require it. Reject any supplied untrusted Origin with 403 using `isTrustedOrigin`. Only trusted origins receive browser CORS access. OPTIONS stays with CORS.
- Strip Authorization before session lookup and dispatch on authorize, OAuth sign-in, both helpers, Continue and consent only. Strip cookies on register, token and revoke. Preserve client authentication.
- Extend `isBlockedAuthPath` after stripping exactly `/api/auth` and normalizing like Better Auth. Under `/oauth2` allow GET authorize and POST register, continue, consent, token and revoke only. Block organization routes as today, `/admin/oauth2`, `/jwks`, `/.well-known/*` under A and encoded, duplicate-slash or trailing-slash aliases. Return existing 404 JSON `{error:"Not available in version 1"}`.
- OAuth errors use JSON `{error,error_description?}` unless a redirect is specified. Throw typed Better Auth `APIError` before generic handling. Database outages return generic 503 without credentials or fallback.

### 2.3 POST A/oauth2/register

**Input.** Unauthenticated JSON with nonempty `redirect_uris`. Omitting `client_name` leaves the stored name null. If supplied, it must be a nonblank string or return 400 `invalid_client_metadata`. Other optional descriptive fields are `client_uri,logo_uri,contacts,tos_uri,policy_uri,software_id,software_version,software_statement`.

**Checks.** Use provider URI validation. All callbacks must be absolute, without credentials or fragments. Honor explicit `application_type` of web or native. Otherwise infer native for any private scheme or exact HTTP loopback, web for the rest.

- Web accepts non-loopback HTTPS. Native also accepts HTTP on exactly localhost, 127.0.0.1 or [::1], and private schemes per `isNativePrivateUseRedirectUri`.
- Private means a reverse-domain scheme followed by a single slash without authority, or a scheme with host and slash-prefixed path. Reverse-domain requires at least two dot-separated ASCII alphanumeric labels, allowing interior hyphens and starting with a letter. Exclude http, https, ws, wss, file, ftp, mailto, javascript, data, vbscript, blob, about and view-source.
- Accept `token_endpoint_auth_method` from `methods` (default `client_secret_basic`). Default `grant_types` to both configured grants for older clients. Explicit lists must include authorization code and no unsupported grants. Only `response_types:["code"]` is supported and defaulted. Optional space-separated `scope` may contain only configured scopes.
- Reject `jwks,jwks_uri,backchannel_logout_uri,backchannel_logout_session_required,post_logout_redirect_uris,skip_consent,subject_type,resources`. If supplied require `dpop_bound_access_tokens:false` and `require_pkce:true`. Forward only supported metadata. Ignore other fields including server-assigned IDs, secrets, timestamps, owner, reference and status to prevent clients controlling server state.

**Write.** Insert a fresh `OauthClient` with generated ID, unique `clientId`, timestamps, encrypted nonexpiring confidential secret, `redirectUris,grantTypes,responseTypes,applicationType,tokenEndpointAuthMethod` and respective descriptive columns `name,uri,icon,contacts,tos,policy,softwareId,softwareVersion,softwareStatement`. The provider stores both configured scopes as the ceiling even for subset registration. No owner, discovery ID, resource links or consent. Absent `requirePKCE` means required.

**Output.** 201 no-store JSON with `client_id,client_id_issued_at` (Unix seconds), effective `redirect_uris,application_type,grant_types,response_types,token_endpoint_auth_method`, space-joined `scope`, supplied descriptive metadata and `disabled:false,dpop_bound_access_tokens:false`. Only confidential clients receive `client_secret,client_secret_expires_at:0`. In 1.7.20 a code grant implicitly permits the refresh grant.

**Errors.** 400 `invalid_redirect_uri` for bad or missing callbacks, `invalid_scope` for unsupported scopes, `invalid_client_metadata` for other violations including DPoP or disabled PKCE.

## 3. Database invariants

Generate the configured PostgreSQL schema, update `packages/db/prisma/schema.prisma`, migrate and regenerate Prisma. Preserve provider fields, JSON, lists, indexes and unique token hashes. Provider models are `OauthClient, OauthResource, OauthClientResource, OauthRefreshToken, OauthAccessToken, OauthConsent, OauthClientAssertion`. Tangow adds `McpOAuthSelection` and `McpOAuthCode`. The plugin seeds R. Existing outbound MCP data stays separate.

| Record | Constraints and lifetime |
| --- | --- |
| Grant | Tuple columns NOT NULL and jointly unique. FK `(referenceId,userId)` → `SpaceMember(spaceId,userId)` ON DELETE CASCADE. Better Auth generates `id` on insert. Keep it on updates. After deletion a new approval gets a new ID. Add nullable `lastUsedAt` and required `expiresAt`. Materialize SQL default `CURRENT_TIMESTAMP + make_interval(secs => N)` with N equal to §2.1’s `refreshTokenExpiresIn`. See §4.12 step 2 for extensions. |
| `McpOAuthSelection` | Primary key `(sessionId,requestKey)`, session delete cascade, required `spaceId,expiresAt`, nullable `decisionAt`. Keep space ID as text without FK so deletion leaves a stale choice to reject rather than silently selecting another space. |
| `McpOAuthCode` | Primary key `id`, required indexed `grantId` referencing the grant. Both token tables’ indexed `authorizationCodeId` reference this binding. Cascade all three links. No FK to Verification because its nonunique identifier is consumed before token issuance. |
| Tokens | Client FKs target `clientId`. Both have nullable JSON `confirmation` for sender key binding and nullable session FKs with SET NULL. |

**Session lifetime.** Cookie or session expiry alone leaves access tokens and grants intact. Code exchange still requires a live session. On session deletion through Better Auth (including sign-out), the provider snapshots linked token IDs before deletion. After SET NULL it revokes all those access tokens and only refresh tokens lacking offline access by ID. This is best effort, with failures logged. The grant and offline refresh survive. No session check on refresh or MCP.

## 4. Authorization by request

Use `packages/auth/src/mcp-oauth.ts` for Tangow hooks. Wrap each `auth.handler` dispatch in a fresh Node `AsyncLocalStorage.run` store. Provider exports `getOAuthProviderState` and `verifyOAuthQueryParams`. Use existing `env.authSecret` passed as `createAuth`’s `secret`.

### 4.1 GET A/oauth2/authorize

- **Input.** Query `client_id,redirect_uri,response_type,code_challenge,code_challenge_method`. Optional `state,scope,resource,prompt`.
- **Checks.** Inspect decoded occurrences with `URLSearchParams.getAll`. Default absent `scope` to both configured scopes in ASCII order and absent `resource` to R. Forward only listed inputs with defaults applied.
  - For a supplied `resource` require exactly one value equal to R.
  - For a supplied `scope` require exactly one value. Split on ASCII spaces, discard empty pieces, deduplicate and sort ASCII ascending. Require `tangow:configure`. Only `offline_access` may accompany it. Forward space-joined.
  - Reject duplicate remaining inputs, empty state, prompts other than `consent` or `none`, `dpop_jkt` and reserved `sig,exp,ba_iat,ba_param,ba_pl`.
  - Leave `response_type=code` validation to the provider. It verifies enabled client, registered callback, scope, resource and S256 PKCE before post-login. Native HTTP loopback matching allows a different port.
- **Writes.** With a session run §4.3. Otherwise none.
- **Output.** Browser navigation returns 302 to login without a session or to §4.3’s destination. Client callbacks carry code or error, supplied state and `iss=A`.
- **Errors.** The provider verifies the callback even for response type errors. Never send an error to an unverified callback.

| Condition | Response |
| --- | --- |
| Mount rejects resource, scope or other input | 400 JSON `invalid_target`, `invalid_scope` or `invalid_request` respectively |
| Client or callback unverifiable | Local error page |
| Non-code response type | Callback `unsupported_response_type` in fragment for token/id_token types, otherwise query |
| Missing type or bad PKCE | Callback `invalid_request` |
| Provider rejects scope or resource | Callback `invalid_scope` or `invalid_target` |
| `prompt=none` needs login, picker or approval | Callback `login_required`, `interaction_required` or `consent_required` respectively, no UI |

**Signed browser transport for §§4.2–4.8**

1. On login, picker and consent redirects the provider puts the authorization fields directly in the page URL query. It adds Unix expiry `exp` in seconds and `ba_iat` in milliseconds. Only the consent redirect adds `ba_pl=<session.id>`, even after automatic selection. The provider appends repeated signed names `ba_param`, signs the query and appends `sig`.
2. Call the entire search string without `?` **Q**. Pass Q unchanged as JSON string `oauth_query` on POST or as one URL-encoded `oauth_query` value on GET. Thus `ba_pl` travels inside Q. Reject `oauth_query` on other POST routes. Forward only documented JSON fields.
3. Before dispatch require `await verifyOAuthQueryParams(Q,env.authSecret)` (400 `invalid_signature` if missing, invalid or expired). Retain `exp` in the request store. After login require a cookie session (401 `unauthorized`) and enabled client (409 `invalid_request`). Apply the phase rules below before dispatch.
4. The provider strips `sig,exp,ba_iat,ba_pl` before exposing the query string via `(await getOAuthProviderState())?.query`. Ignore residual `ba_param`. Send `Accept: application/json` on browser POSTs and follow only returned `200 {redirect:true,url}` destinations.

**Phase rules.** Read `new URLSearchParams(Q).getAll("ba_pl")` from verified Q. No values means pre-consent. Exactly one value matching the current session ID means consent. Reject any other result, a phase mismatch or missing, repeated or unknown helper GET `step` with 409 `invalid_request`. Q alone cannot distinguish the three pre-consent operations. The route and, for helper GETs, `step` select the required rule.

| Rule | Request | Required phase |
| --- | --- | --- |
| Sign-in phase rule | Email sign-in with Q | Pre-consent |
| Picker phase rule | Helper GET with `step=space` or space save POST | Pre-consent |
| Continue phase rule | Continue POST | Pre-consent |
| Consent phase rule | Helper GET with `step=consent` or consent POST | Consent |

### 4.2 POST A/sign-in/email

- **Input.** Standard `AuthPage` JSON `{email,password,oauth_query:Q}` from login.
- **Checks.** Apply §4.1’s sign-in phase rule. Keep ordinary email verification policy. No other login method is configured.
- **Writes.** Better Auth sets the session cookie. Its after hook resumes authorize under that session.
- **Output.** Follow the provider’s JSON redirect from §4.3 before ordinary `App.tsx` navigation.
- **Errors.** Keep sign-in errors. Run sign-up, reset and verification separately to keep Q out of email. Return to the original tab or restart if lost or expired.

### 4.3 Provider transition after authentication or Continue

**Input.** `postLogin.shouldRedirect({headers,user,session,scopes,isContinuation})` runs after callback verification. **Initial authorization** is this hook’s first pass on direct authorize with a session or on resumption after sign-in (`isContinuation=false`). Only Continue sets `isContinuation=true`. Always check the saved choice independently.

**Checks.** Derive the key from validated provider state or verified Q with identical normalization.

```ts
requestKey = H(JSON.stringify([client_id, redirect_uri, code_challenge,
  state ?? null, sortedScopes, R]))
```

Use the decoded request callback including actual port, never the registration template. `sortedScopes` is §4.1’s string array. Excluding prompt and signing fields keeps the key stable across redirects.

A **valid choice** is an `McpOAuthSelection` matching the current session ID and request key with `expiresAt > now`, an eligible space and `decisionAt IS NULL`. Only the two reference calls within the claiming Allow POST substitute §4.8’s claim comparison for the null check.

**Writes.** A fresh authorize clears expired rows for that session and treats them as absent. Resuming a signed step never clears or replaces a stale choice.

- Reuse a valid choice. Only when absent on initial authorization (including resumed sign-in), automatically select and insert the sole eligible space if there is one. For both automatic and manual inserts set `expiresAt` from verified Q’s `exp`, or now plus `selectionLifetime` seconds for direct authorize with an existing cookie and no Q. Never extend on retry or re-signing.
- Return false in both cases and proceed inline without Continue. If initial authorization still has no choice, return true for the picker.

**Output.** After selection, `prompt=consent` goes directly to signed consent without calling the reference hook yet. Otherwise the provider calls `postLogin.consentReferenceId({user,session,scopes})` before looking up consent.

On every reference call revalidate the choice, return its space ID, and conditionally delete expired consent for the tuple by ID where `expiresAt <= now`. Clear any prior pin. If a live grant covers the requested scopes, save the following approved context in this request’s store.

```ts
{grantId, clientId, userId, referenceId: spaceId, sessionId,
 requestKey, scopes: sortedScopes, resources: [R]}
```

When consent already covers the request, issue a code (§4.9) without recording a new decision. Otherwise redirect to signed consent.

**Errors.** Reject invalid existing or missing required choices with 409 `invalid_request`. For top-level navigation use the local error page. Silent requests follow §4.1.

### 4.4 GET A/mcp/authorization (picker)

- **Input.** Query `step=space&oauth_query=<encoded Q>`.
- **Checks.** Apply §4.1’s picker phase rule. If a selection exists, require a valid choice.
- **Writes.** None.
- **Output.** 200 `{clientName,spaces:[{id,name}],selectedSpaceId:string|null}`. Return raw registered name or null throughout. List all eligible spaces by name then ID (both ascending, PostgreSQL C collation). Initially select none, or the saved ID on reload. Render the empty list per §7.
- **Errors.** Stale or decided selection → 409 `invalid_request`.

### 4.5 POST A/mcp/authorization/space

- **Input.** JSON `{oauth_query:Q,spaceId}` from picker.
- **Checks.** Apply §4.1’s picker phase rule. Check current eligibility.
- **Writes.** Insert the immutable choice under §4.3, resolving key conflicts against the saved row. Only a valid same-space retry succeeds.
- **Output.** 200 `{ok:true}`. Keep the saved choice selected and call Continue.
- **Errors.** Changed, stale or ineligible choice → 409 `invalid_request`.

### 4.6 POST A/oauth2/continue

- **Input.** JSON `{postLogin:true,oauth_query:Q}` from picker.
- **Checks.** Apply §4.1’s Continue phase rule. Require a valid choice before dispatch.
- **Writes.** Provider resumes §4.3 with that selection.
- **Output.** JSON redirect to signed consent or client callback.
- **Errors.** Missing, expired or decided choice → 409 `invalid_request`.

### 4.7 GET A/mcp/authorization (consent)

- **Input.** Query `step=consent&oauth_query=<encoded Q>`.
- **Checks.** Apply §4.1’s consent phase rule and require a valid choice.
- **Writes.** None.
- **Output.** Same 200 shape as picker, with only the chosen space and its ID.
- **Errors.** Account change, invalid choice or reload after either decision → 409 `invalid_request`.

### 4.8 POST A/oauth2/consent

- **Input.** JSON `{accept:boolean,oauth_query:Q}`.
- **Checks.** Apply §4.1’s consent phase rule and require a valid choice before claiming.
- **Writes.** For either decision atomically set `decisionAt` to now on the valid session/key row where `decisionAt IS NULL`. Require one update. Save the returned `sessionId,requestKey,spaceId,decisionAt` in this request’s store. Deny stops here, preserving prior grants.
  - On Allow both reference calls repeat §4.3’s session, key, expiry and eligibility checks. Each requires the row to match all four stored claim fields, including the non-null decision timestamp. The first call supplies the space for the provider’s tuple lookup. The provider inserts or updates consent in place, replacing scopes and resources even when narrower. Broader credentials then fail coverage.
  - It removes the consent prompt and resumes authorize, skipping the picker. The second reference call now pins the persisted ID even on first approval. Claim, consent write and code transaction commit separately. Later failures never reopen a decision.
- **Output.** JSON redirect to callback with `access_denied` on Deny or a code on Allow. Closing the page without submitting makes no decision.
- **Errors.** Failed claim, stale choice or competing tuple insert (Prisma P2002 at `oauthConsent.create`) → 409 `invalid_request`.

### 4.9 Issue the code internally

- **Input.** The provider generates a code and calls `databaseHooks.verification.create.before(data,ctx)` with `data.identifier=H(code)`. Only handle parsed `data.value` tagged `type:"authorization_code"`. Leave other verifications alone.
- **Checks.** Require the final request-local pin. Compare `value.query.client_id`, `value.userId`, `value.referenceId`, `value.sessionId`, normalized `value.query.scope` and `value.resource` against §4.3’s context. Recompute the key from `value.query`. Neither key nor grant ID is a provider field. Throw on failure because returning false only skips insertion.
- **Writes.** Use a Prisma query extension on the client passed to `prismaAdapter` for targeted creates. In an unextended-client transaction recheck live coverage by pinned ID and tuple, insert `McpOAuthCode(id=data.identifier,grantId=pin.grantId)`, then return `tx.verification.create(args)`. Roll back both on failure.
- **Output.** Only after commit return the callback code. The provider consumes by this digest and copies it into both token tables’ `authorizationCodeId` through all rotations.
- **Errors.** Missing or mismatched approval or P2003 on `McpOAuthCode.grantId` → 409 `invalid_request` without code, local error page on navigation.

### 4.10 POST A/oauth2/token (code)

**Form rules for token and revoke.** Use `application/x-www-form-urlencoded` with exactly one registered authentication method. Send `client_id` for public clients, HTTP Basic with client ID and secret for `client_secret_basic`, or `client_id,client_secret` in form for `client_secret_post`. Malformed requests including DPoP headers → 400 `invalid_request`. Failed authentication → `invalid_client`, 401 with `WWW-Authenticate: Basic` for Basic, otherwise 400 (401 for missing revoke credentials).

For both token grants accept optional `resource` per §4.1 (400 `invalid_target`), otherwise inherit the original resource. Save only the submitted credential digest in request-local state before dispatch, without a lookup. Unsupported `grant_type` → 400 `unsupported_grant_type`.

- **Input.** Form `grant_type=authorization_code`, `code,redirect_uri,code_verifier`.
- **Checks.** Tangow rejects any `scope` here because the provider would ignore it. The provider authenticates the client before consuming the code.
- **Writes.** Consume Verification once by H(code), then check client binding, callback, resource, scopes, PKCE, user and issuing session. Even a wrong verifier spends the code. Replay can invalidate tokens issued for that code.
- **Output.** Issue under §4.12 with the verified code’s scopes. Issue refresh exactly when they include `offline_access`.
- **Errors.** Supplied scope or missing/expired session → 400 `invalid_request`. Invalid, expired or spent code, mismatched callback, verifier or user → 400 `invalid_grant`. Normalize provider `invalid_user` to `invalid_grant`.

### 4.11 POST A/oauth2/token (refresh)

- **Input.** Form `grant_type=refresh_token`, `refresh_token` and optional `scope`.
- **Checks.** Apply §4.10 form rules. Absent scope inherits the refresh row’s scopes. A supplied scope must satisfy §4.1 and be a subset of that row. The provider authenticates the client, finds `OauthRefreshToken.token=H(refresh_token)`, checks ownership, expiry, resource and subset, handles replay, then loads the user.
- **Writes.** Authenticated replay of a revoked refresh invalidates all refresh families and linked access tokens for this client and user across spaces. Grants survive. This provider response to replay is separate from revoking one space.
- **Output.** Issue under §4.12 with the requested or inherited scopes. Rotate if old or effective scopes include `offline_access`. Dropping it therefore produces one replacement with only `tangow:configure`. Using that replacement returns access alone. The replacement remains reusable until expiry or revocation and cannot regain offline access.
- **Errors.** Invalid scope including expansion or dropping `tangow:configure` → 400 `invalid_scope`. Unknown, foreign, expired or replayed refresh → 400 `invalid_grant`. Normalize the provider’s missing-user `invalid_request` (“user not found”) to the same error.

### 4.12 Issue tokens internally

- **Input.** The provider calls `customTokenResponseFields({grantType,user,scopes,metadata,verificationValue})` after validation and before any rotation. It supplies effective scopes but no refresh row or client argument.
  - For code, use `verificationValue` from §4.9 and H(code) to find `McpOAuthCode.id`.
  - For refresh, reload the unexpired, unrevoked row by the saved digest. Both token types carry `clientId,userId,referenceId,resources,scopes,confirmation` and `authorizationCodeId` pointing to `McpOAuthCode.id`. Neither carries a request key or grant ID.
- **Identity and coverage checks shared with MCP.** Follow the binding to the live grant by ID. Require exact non-null tuple agreement, enabled client, eligibility, matching user, exactly `[R]` on the source and null token `confirmation`. Require grant coverage of both original source and effective scopes. The grant limits rights and never supplies missing scopes.
  - Reject absent users and `isMessagingEmail` identities (trimmed lowercase address ends in `@messaging.invalid`). When `resolveSignupPolicy` returns a nonempty allowlist, require verified email. Existing users need neither list membership nor open signup.
- **Issuance scope check.** After identity and coverage, require `tangow:configure` in effective scopes. Return `{}` from the hook on success.
- **Writes.** After the hook each numbered step commits separately, in order.
  1. On rotation the provider’s `incrementOne` sets `revoked` and `rotatedAt` on the old ID only where `revoked IS NULL`.
  2. Extend the grant only on refresh issuance or rotation, without an absolute cap. Use §4.9’s Prisma query extension on `oauthRefreshToken.create`. In one transaction on the unextended client run `tx.oauthRefreshToken.create(args)` and follow the returned `authorizationCodeId` to the checked live grant. Update that ID and tuple to `expiresAt=GREATEST(expiresAt,newRefresh.expiresAt)`. Require one match or roll back both.
  3. Always insert access. Set `refreshId` only if step 2 created a row.
- **Output.** 200 no-store JSON `{access_token,token_type:"Bearer",expires_in,expires_at,scope,refresh_token?}`. The provider computes `expires_in=exp-iat` from §2.1, `expires_at` is Unix seconds, `scope` space-joins effective scopes. Include `refresh_token` only after step 2.
- **Token endpoint errors.** Check failure, lost rotation, zero matched grants or P2003 on either token’s `authorizationCodeId` → 400 `invalid_grant` after clean rollback of the failing step. Actual database faults including commit or rollback failure take precedence → 503. Withhold both tokens on failure. Earlier commits stand, including refresh and extension if access insertion fails. Losing the response undoes nothing. Restart authorization.

### 4.13 POST A/oauth2/revoke

- **Input.** §4.10 form with `token` and optional `token_type_hint` ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html)).
- **Checks.** Before dispatch look up refresh ownership by `H(stripAccessTokenAuthorizationScheme(token))` using `better-auth/oauth2`. Compare to the decoded Basic or form client ID. For a known foreign refresh substitute `!`, impossible for the provider’s 32-letter tokens, because the provider handles revoked rows before checking ownership. Always authenticate the client.
- **Writes.** The provider deletes an owned access row, or marks an owned refresh revoked then separately deletes access rows linked by `refreshId`. A previously revoked refresh invokes §4.11 replay handling. Unknown and foreign tokens change nothing.
- **Output.** 200 empty including unknown and foreign tokens.
- **Errors.** Missing or empty token → 400 `invalid_request`.

### 4.14 POST R

- **Input.** One `Authorization: Bearer <token>`, JSON-RPC body. Apply `requestBodyLimit(MAX_RPC_REQUEST_BYTES)` before parsing. Ignore cookies. Existing `sessionHeaders` in the API converts app bearer credentials to cookies on app routes only. MCP credentials cannot open an app session.
- **Checks.** On every request including initialize and list require unexpired `OauthAccessToken.token=H(token)` with `revoked=null`. Apply only §4.12’s shared identity and coverage checks with the access row’s own scopes. Then check scope separately using the table below.
  - Build `Actor={userId,spaceId,email,isDeploymentOwner}` from the exact membership’s user. Set owner only when `DeploymentSettings["default"].ownerUserId === userId`, without exception to authorization. Avoid `requireMembership` because it can fall back to another space.
  - Create a fresh `McpServer({name:"tangow",version:apiVersion},{instructions})` using `apps/api/package.json` and §7. Register §5, connect `WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})` and call `handleRequest`. In `parsedBody` default only omitted `tools/call` arguments to `{}`, including each batch element. Leave invalid values, envelopes, media types and protocol negotiation through `2025-11-25` to the SDK.
- **Writes.** An admitted request may finish after removal. On 200 or 202, including list and tool errors, advance `lastUsedAt` monotonically by admitted grant ID. Ignore missing rows and accounting failures.
- **Output.** 200 JSON or 202 empty for notifications. Close on completion or abort. No SSE, replay or persistent session.
- **Errors.** Authenticated GET or DELETE → 405 `Allow: POST`. Oversize POST → 413. Unsupported method in JSON-RPC or malformed envelope → SDK protocol error. HTTP refusals have no tool result or identifying detail.

For authentication failures send `WWW-Authenticate: Bearer resource_metadata="<O>/.well-known/oauth-protected-resource/mcp"` with these [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750.html) additions.

| Condition | Status | Append |
| --- | --- | --- |
| Missing credential | 401 | Nothing |
| Malformed or invalid token, including failed identity or coverage | 401 | `, error="invalid_token"` |
| Otherwise valid but lacks `tangow:configure` (defensive check) | 403 | `, error="insufficient_scope", scope="tangow:configure"` |

## 5. Tool contracts

Add `@modelcontextprotocol/sdk@1.30.0` to `apps/api`. Each tool except the guide calls the indicated procedure on `createRouterClient(router,{context:{actor,signal}})` from `@orpc/server` with the existing `createRouter`. Preserve authorization, validation and side effects. Apply §1’s **Access limits**. No tool switches space. Omit optional titles and annotations.

### 5.1 Registration and errors

Reuse Zod 4.6.2 schemas from `packages/contracts/src/{domain,rpc}.ts`. In `rpc.ts` export the existing `botId` object as `ListRoutinesInput` and the inline update routine and skill list objects as `UpdateRoutineInput` and `ListAgentSkillsInput`. Only the skill list RPC wraps that object in `.optional()`. Define `EmptyInput=z.object({})`.

`registerTool` accepts `ZodRawShapeCompat | AnySchema`. Pass each complete object as `inputSchema`. Refined objects remain objects in Zod 4, so discovery sees their fields and `safeParseAsync` runs refinements. Flattening to `.shape` loses checks.

In the tables parentheses mark optional inputs. Each result names the schema inside `outputSchema=z.object({result:…})`. Parse before serialization, including array elements. Return `structuredContent:{result:value}` and `content:[{type:"text",text:JSON.stringify(structuredContent)}]`. Empty lists are `[]`. Omit `preview` from bots and groups under §1’s **Access limits**.

- Unknown tool or SDK input rejection returns SDK `isError:true` with validation text only, before RPC. See §5.2 for the model validation example.
- On RPC failure return `isError:true`, `structuredContent:{code,message}` and `content:[{type:"text",text:message}]`. Map `FORBIDDEN` and hidden-resource `IsolationError` to `NOT_FOUND`. Map RPC input validation to `BAD_REQUEST`. Preserve §7 codes, default to `INTERNAL_SERVER_ERROR` and use only §7 messages. Log unexpected failures by tool name without payloads, private URLs or credentials.

### 5.2 Bots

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

Create also creates a thread. Instructions allow 20,000 characters. Computer mode (team or dedicated) is creation-only. Only `create_bot` supports replay. Reuse the same 1–120 character `spawnKey` on a deliberate retry. For the same user and space this returns the active bot unchanged without comparing other valid inputs. Archiving frees the key.

Update owned active bots only. Set both model fields to select a connected model or clear both with null. Configuration needs no default model. For example, an otherwise valid `update_bot` with just one model field yields `MCP error -32602: Input validation error: Invalid arguments for tool update_bot: Model provider and model id must both be set or both cleared at modelId`.

### 5.3 Groups

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_groups` → `groups.list` | EmptyInput | McpGroupSchema[] |
| `create_group` → `groups.create` | CreateGroupInput `name, botIds (description, userIds)` | McpGroupSchema |
| `update_group` → `groups.update` | UpdateGroupInput `groupId (name, description, botIds, userIds, leadBotId, pinned, sectionId)` | McpGroupSchema |

`McpGroupSchema = GroupSchema.omit({preview:true})` returns `id, spaceId, name, description, pinned, sectionId, archivedAt, members, people, creatorId, canManage, leadBotId, threadId, unread, updatedAt, createdAt`.

- `members` contains `GroupMemberSchema` summaries `botId, name, color, shapeSeed, avatarCharacter, status?, canUse`. No nested bot DTO or extra blanking.
- `people` contains `GroupPersonSchema` entries `userId, name, image`.

List active groups the actor participates in with an active bot. Create includes the creator and creates a thread. Require distinct space members and 1–6 distinct bots. New bots must be active in this space and owned by the actor or shared with the space or actor. Existing members may stay after sharing ends.

Participants can change their pin and section. Only the creator manages shared fields (`canManage = creatorId === actor.userId`). Nobody inherits that power if the creator leaves. Arrays replace lists. Removal can cancel runs and disables removed people’s routines posting here. The router handles cancellations and omits run IDs.

### 5.4 Routines

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_routines` → `routines.list` | ListRoutinesInput `botId` | RoutineSchema[] |
| `create_routine` → `routines.create` | CreateRoutineInput `botId, name, prompt (crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval)` | RoutineSchema |
| `update_routine` → `routines.update` | UpdateRoutineInput `routineId (name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, runAt)` | RoutineSchema |

`RoutineSchema` returns `id, botId, name, prompt, crons, timezone, active, notify, webhookEnabled, githubEnabled, messageProvider, requireToolApproval, lastRunAt, lastRunStatus, lastRunFailureKind, nextRunAt, createdAt`. Both inputs and outputs satisfy §1’s **Access limits** and contain no webhook URL field. No projection is needed, even on create.

Only owned active bots and owned non-internal routines. Require a schedule or trigger. Defaults are inactive, UTC, notifications and triggers off, approval on. The router validates schedules and timezones, records events and queues or reschedules eligible runs. Replacing the prompt sets internal `untrustedPrompt=false`.

Create a one-shot inactive with `crons:["@once"]`. Mixing schedules or creating an active one-shot → `BAD_REQUEST`. Arm a never-run unscheduled one-shot by updating with `active:true` and `runAt` (future ISO datetime with Z or offset, within 1,825 days). Supplying `runAt` alone while inactive → `BAD_REQUEST`.

### 5.5 Skills

| Tool → RPC | Input schema and fields | Result |
| --- | --- | --- |
| `list_agent_skills` → `agentSkills.list` | ListAgentSkillsInput `(botId)` | AgentSkillCatalogEntrySchema[] |
| `create_agent_skill` → `agentSkills.create` | CreateAgentSkillInput `(content, name, description, body)` | AgentSkillSchema |
| `update_agent_skill` → `agentSkills.update` | UpdateAgentSkillInput `skillId (content, name, description, body)` | AgentSkillSchema |

- `AgentSkillCatalogEntrySchema` returns `id, name, description, source, readOnly, availability, visibleBotIds`.
- `AgentSkillSchema` returns `id, name, description, content, source, readOnly, createdAt, updatedAt`.

Preserve catalog precedence. Managed builtins win over every matching trimmed, case-insensitive name. Then come volume entries (newest per source and lowercase name, also per bot for bot volumes), then user files. User and volume names can coexist. With `botId` return only entries visible to that bot, with its bot volume hiding shared volume namesakes. Without it retain both.

Create requires a complete SKILL.md or name and description. Update requires at least one change field and an owned user skill ID. Missing or read-only → `NOT_FOUND`. Nonblank content replaces the whole file and wins over parts. Otherwise body is Markdown below frontmatter. Preserve omitted parts on update. Creating or renaming to a builtin or another user file’s name → `CONFLICT`.

### 5.6 Team design guide

`get_team_design_guide` takes `EmptyInput`, calls no RPC and returns only `content:[{type:"text",text:file}]` with the exact UTF-8 guide. No output schema or structured content.

Load `apps/api/src/mcp/skills/team-design/SKILL.md` relative to the MCP module URL at startup. The API image copies source and runs tsx. Fail startup if missing. Keep it outside `skills/agent` with no managed catalog registration because only external agents need it.

Keep the English guide within 400 words to limit per-call context. Use YAML frontmatter with `name: team-design` and §7's description. The slice 2 implementer writes the remaining prose. Test byte parity against the shipped file to avoid a second copy. Teach this sequence.

1. Ask for outcomes, recipients, cadence or events, constraints and evidence of completion.
2. List current configuration. Prefer updates. Propose one bot per responsibility with Role, Outcome, Inputs, Definition of done and Escalation. Use routines for schedules or supported events and groups for coordination.
3. Obtain approval before writes. Never automatically replay writes. After an ambiguous response read back first. For a deliberate bot creation retry follow §5.2.
4. Summarize changes. Use §7’s two guide hand-off sentences for model setup and connector sign-in. Follow §1’s **Access limits** for secret entry.

## 6. Account revocation

Add `oauthGrants` to `appContract` and `authed` in `apps/api/src/router.ts`, app session only.

- `list()` returns `{id,clientName:string|null,spaceId,spaceName,lastUsedAt:string|null}[]` for the actor user’s unexpired grants on eligible spaces across the account. One row per grant ID. Re-registration creates an independent identity even with identical metadata. Sort by last use descending (null last), then raw client name (null as empty), space name and grant ID using §4.4’s ascending text order and collation. Serialize timestamps as ISO strings.
- `revoke({grantId:Id})` deletes by ID and actor user ID, cascading per §3. Return `{ok:true}` even for absent or foreign IDs. No owner override. Preserve sibling grants and their tokens.

## 7. Screens and copy

In `apps/web/src/App.tsx` put the OAuth pages outside the signed-in shell. Put `<meta name="referrer" content="no-referrer">` before assets in `apps/web/index.html`. This protects signed queries from the first request across SPA routes, including sign-in and Electron. Use `onboarding-screen.tsx`, Quiet tokens from `docs/design-system.md` and existing Button, OptionTile, SettingRow, AlertDialog and Shimmer primitives.

In `settings-sections.ts` and `SettingsOverlay.tsx` add `connected-apps` after Providers in Settings → Account and the command palette. Use Lucide Plug to identify integrations. Format ISO last use via `Intl.DateTimeFormat(appLocale,{dateStyle:"medium",timeStyle:"short"})` in the device zone for recognizable local times. Escape client and space names as plain text. No remote logos. Extract English UI strings with `pnpm --filter @tangow/web intl:extract` and use the existing English fallback pending translations. Protocol and guide text stay English.

Show a skeleton while loading, disable controls while submitting, focus the heading on entry and announce and focus inline errors. Return focus to the row or list after confirmation.

| Context | Exact text and interaction |
| --- | --- |
| Picker | “Choose a space” · space names only, selection per §4.4 · “Continue” |
| No choices | “You don’t have access to a space.” No action. |
| Consent | “Allow {clientName} to configure {spaceName}?” · “Can read, create, and update bots, groups, routines, and skills.” · “Deny” · “Allow” |
| Missing client name | Render “Unnamed app” for null. Use the same fallback defensively for blank stored names. §2.3 rejects blank names at registration. |
| OAuth terminal failure (takes precedence) | “Start again from your connected app.” Hide actions on the local error page, unusable return, picker or consent 400/401/403/409, or **any** failed Continue, Allow or Deny, including network errors, 429 and 5xx. Restart from the client with a new PKCE challenge to avoid repeating decisions. Any committed grant follows normal reuse. |
| OAuth network error, 429 or 5xx on picker GET, consent GET or picker save only | “Couldn’t reach Tangow.” · “Retry” repeats the identical request. Respect Retry-After. |
| Navigation and panel | “Connected apps” · client, space, last use or “Never used” · “Revoke” with accessible name “Revoke access for {clientName} in {spaceName}” |
| Connected apps empty or load failure | “No connected apps.” or “Couldn’t load connected apps.” · “Retry” |
| Connected apps confirmation | “Revoke access for {clientName} in {spaceName}?” · “Cancel” · “Revoke”. Refresh without toast on success. On failure retain row and dialog, show “Couldn’t revoke access.” and allow retry. |
| Initialize `instructions` / guide tool description / frontmatter description | “Read the team design guide before creating bots or groups.” / “Read the Tangow team design guide.” / “Design a Tangow team and configure it with the person’s approval.” |
| Other tools | “List {plural}.” · “Create a {singular}.” · “Update a {singular}.” Use bot, group, routine, skill and regular plurals. Exception “List routines for a bot.” |
| BAD_REQUEST | “Invalid request.” Only for `bots.update` with error message exactly “Connect that model provider first” (`MODEL_PROVIDER_NOT_CONNECTED_MESSAGE` in `packages/core/src/run-failure.ts`) use “Connect that model provider in Tangow, then retry.” |
| NOT_FOUND | “Resource not found” (intentionally no final period) |
| CONFLICT / UNAUTHORIZED / TOO_MANY_REQUESTS | “Configuration conflict.” / “Authorization required.” / “Too many requests. Try again later.” |
| INTERNAL_SERVER_ERROR | “Tangow couldn’t complete the request.” |
| Guide hand-off only | “Connect a model in Tangow before running the bot.” / “Sign in to the connection in Tangow before running the routine.” |

## 8. Acceptance and delivery

Automate offline with fake data.

1. Exercise §§2 and 4 over HTTP, including alias and credential isolation, trusted and absent origins, challenges, unsupported authentication and rejection of non-null token `confirmation` (§4.12). Inspect both Caddy route blocks for exact match and order, resolve both Vite proxy maps and test paths against a local stub. Keep outbound callback routing intact.
2. Run §4 against the pinned provider with public loopback and confidential HTTPS clients. Cover sign-in and existing cookie, zero/one/many spaces, explicit and silent prompts, approval, denial, state/issuer, invalid redirect, PKCE, omitted and narrowed scopes, signed marker transport, tampering, direct Continue/consent, account change, separate challenges in two tabs, expired and decided choices, concurrent Allow and re-registration.
3. On PostgreSQL test migration, constraints, fixed-clock expiry, pin failure and rollback, single use, rotation, each failed token write and surviving commits, authenticated cross-space replay, session expiry versus logout, both revocations, foreign clients and users, stale code or refresh after reapproval, membership removal and re-addition, space/user deletion, §6 grant ordering and last use. Verify next-request refusal after revoke even on an initialized connection.
4. Use local SDK clients, real router, seeded spaces and fake event/job/model adapters. Assert exact inventory, descriptions, guide, inputs, refinements, output schemas and errors. Exercise bot replay, group ownership, one-shot scheduling, routine filtering, skill precedence and editability, foreign IDs, hidden instruction and preview sentinels, unknown names and model hand-off.
5. Playwright covers authorization through revoke, denial and automatic selection. Capture picker, consent and settings at desktop and 390×844 via `captureScreenshot`. Run test-audit on changed tests and `pnpm test:e2e:affected` before pushing. No local Electron suite or native changes.

Keep the feature PR to main in draft with the repository’s Sub-PRs checklist until all three slices work together, including revocation.

1. Provider, migration including `lastUsedAt`, discovery, browser approval UI, shared identity checks and token revocation.
2. Guarded MCP, last-use updates, tools, guide and setup docs.
3. Grant RPC, settings, end-to-end coverage and one CHANGELOG entry under Unreleased → planned feature merge date → Added. Correct the date before merging the feature PR to main. Use the copy below.

Create `docs/agent-access.md` in slice 2. For each §1 client give the exact command, config or menu path to add R, DCR choice (Claude’s “Automatic registration (DCR)”), login, space selection, approval, verification via list_bots, reconnect and revoke. Document HTTP loopback for local CLIs and [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) using public HTTPS on port 443 through Anthropic's cloud. Verify those instructions manually with disposable registrations at release. External services stay outside merge checks.

> **Set up a Tangow space from your agent.** Approve an MCP client for one space. Revoke access in Connected apps on web or desktop. See [agent access](docs/agent-access.md) for setup.
