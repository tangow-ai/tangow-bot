# Authorize an MCP client and manage its access

## 1. Scope and vocabulary

Implement [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) with OAuth 2.1, dynamic client registration (DCR), S256 PKCE and opaque tokens for one space. The external client opens the system browser for login, selection and consent, including on a machine running Electron. Use the browser’s cookies, never an embedded app window, Electron origin or cookie transfer. Electron shares the web Connected apps panel using its own ordinary app session. Mobile browsers need no Expo changes.

| Term | Meaning |
| --- | --- |
| O, A, R, W | O is the origin of `env.authUrl` (BETTER_AUTH_URL defaults to WEB_ORIGIN). A = O + `/api/auth`, R = O + `/mcp`, W = `env.webOrigin` without trailing slash. Never infer these from Host. |
| Tuple | Registered `OauthClient.clientId` (distinct from row ID), user ID and space ID, stored as `clientId,userId,referenceId`. An enabled client exists with `disabled IS NOT TRUE`. |
| Grant | One `OauthConsent` row for a tuple. A live grant is unexpired with `resources=[R]`. It covers a scope set if it contains every member. |
| Eligible | Exact `SpaceMember(spaceId,userId)` with `Space.deletingAt = null`. Ignore the app's active space and space header throughout OAuth and MCP. |
| Q | Entire signed browser query without `?`, carried as `oauth_query` between steps. |
| `ba_pl` | Provider-signed session ID marking completed space selection. |
| Choice | A stored space selection for one session and authorization request. A claim is the four-field result of §4.8’s winning update. |
| Request store | Per-dispatch memory shared by Tangow’s checks, hooks and Prisma extension. It never spans redirects. |
| Pin | The request-local object set in §4.3 for code issuance. Its `grantId` binds the code to that particular grant even if the tuple is later reapproved. |
| H(value) | SHA-256 of UTF-8 bytes, encoded as unpadded base64url, the provider's token digest. |

## 2. Routing and registration

Mount in Hono (`apps/api/src/app.ts`). Proxy only OAuth discovery paths (`/.well-known/oauth-*`, `/.well-known/openid-configuration*`) to the API before SPA fallback in `infra/compose/Caddyfile.{prod,cloudflare.example}` and `apps/web/vite.config.ts` (dev and preview). Preserve headers, bodies, unrelated well-known files and SPA fallback for the existing `/mcp/oauth/callback` (`McpOAuthCallbackPage` in `apps/web/src/App.tsx`). Slice 2 alone mounts and proxies R’s exact path.

O always serves discovery and A. Keep the proxies on W even when W differs, returning the same metadata pointing to O. In that case the deployment must also route O to the API. Add `oauthOrigin:O` to the existing `/api/auth/capabilities` response on W so OAuth pages can fetch A with `credentials:"include"`. Use W as the trusted browser Origin and O’s session cookie. Use same-site origins for cookie continuity. If a browser withholds the cookie, fail the session check without falling back to an app session.

| Component | Owner |
| --- | --- |
| Hono routes, discovery, Origin, CORS, body limits and response headers | `apps/api/src/app.ts` |
| Request store, pre-dispatch filters for registration, authorize, Q, phases and forms, normalized errors, helper logic, hooks and Prisma extension | `packages/auth/src/mcp-oauth.ts`, exported through `packages/auth/src/index.ts` |
| Grant lookup and usage | `packages/auth/src/mcp-grants.ts` |
| Account RPC and screens | `apps/api/src/router.ts` and `apps/web` respectively |

Bind `createMcpOAuthHandler(auth:ReturnType<typeof createAuth>,prisma:PrismaClient,secret:string):(req:Request)=>Promise<Response>` once. Route helpers to its internal `getAuthorization` and `saveSpace` (same handler signature). The auth catch-all calls `isBlockedAuthPath` first, then delegates allowed requests to this handler. Forward unrelated requests unchanged to `auth.handler` after the reserved-field check below.

### 2.1 Provider and discovery

In `packages/auth/src/index.ts`, add [@better-auth/oauth-provider 1.7.20](https://www.npmjs.com/package/@better-auth/oauth-provider/v/1.7.20) alongside `bearer()` and `organization()`. Keep Better Auth, core and Prisma adapter at 1.7.20. Set top-level `betterAuth({onAPIError:{errorURL:W + "/oauth/error"},…})` as the instance-wide error redirect default. In `createAuth` wire the picker and space reference hooks (§4.3), the verification hook and Prisma query extension for code issuance (§4.9), and the token issuance checks (§4.12).

```ts
// Seconds. The provider also uses codeExpiresIn for signed queries.
const codeExpiresIn = 600
const selectionLifetime = codeExpiresIn
const refreshTokenExpiresIn = 2_592_000
const methods = ["none", "client_secret_basic", "client_secret_post"]
const scopes = ["offline_access", "tangow:configure"]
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

Use ASCII ascending scope order everywhere, including discovery, the DCR ceiling, authorization, stored scopes and token responses. No device flow, client discovery or token prefixes.

**Client authentication.** The `methods` array above is Tangow’s exact DCR allowlist and the value of both advertised method lists. Override the raw metadata lists explicitly. Raw discovery omits `none` on revoke even though the endpoint accepts it. It also lists `private_key_jwt`, which Tangow excludes. Require S256 at authorization and a verifier at code exchange for all three methods.

| Registered `token_endpoint_auth_method` | DCR secret | Token and revoke credentials |
| --- | --- | --- |
| `none` (public, explicit) | No stored or returned secret | Form `client_id` alone |
| `client_secret_basic` (default if omitted) | Confidential | HTTP Basic with client ID and secret |
| `client_secret_post` | Confidential | Form `client_id,client_secret` |

**Rate limits.** Leave defaults unchanged. Production Better Auth uses in-process path and IP buckets, shared per path when IP is unavailable. Plugin limits per 60 seconds are register 5, authorize 30, token 20 and revoke 30. Core limits per 10 seconds are sign-in 3, Continue and consent 100 each. Discovery and helpers bypass this limiter. Preserve 429 and copy Better Auth’s `X-Retry-After` seconds to `Retry-After` if absent. Expose `Retry-After` through CORS.

**Discovery.** GET returns 200 JSON below. On these exact paths reject every other method except OPTIONS with empty 405 and `Allow: GET`. Check the original method to catch Hono’s implicit HEAD. Other paths under the proxied root prefixes return empty 404, including `/.well-known/oauth-protected-resource/other`. Requests under A follow §2.2.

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

In Hono apply existing credentialed CORS and body limits (`apps/api/src/request-body-limit.ts`), then mount Tangow’s `A/mcp/authorization` and `A/mcp/authorization/space` before the Better Auth catch-all. Unsupported helper methods except OPTIONS return empty 405 with `Allow: GET` or `Allow: POST` respectively. Check the original method including HEAD. Never log queries, codes, credentials, tokens or bodies.

- Require Origin only on four browser POSTs (sign-in with Q, space save, Continue and consent). Check supplied Origin on those routes, GET authorize, helper GET, register, token and revoke. Missing required, empty or untrusted (`!isTrustedOrigin(origin,env)` in `app.ts`) → empty 403. Discovery and unrelated routes keep existing CORS. OPTIONS stays with CORS.
- On POST under A reserve body field `oauth_query` for the four browser routes above. After decoding JSON or form data, reject its presence elsewhere with 400 `invalid_request` before filtering, including register, token and revoke. Keep ordinary sign-in without Q unchanged.
- Set `Cache-Control: no-store` on helpers and OAuth redirects (including JSON). Keep other provider headers and normal discovery caching. Use §7’s document referrer policy.
- Strip Authorization before session lookup and dispatch on authorize, `A/sign-in/email` with `oauth_query`, both helpers, Continue and consent. Strip cookies and Authorization on unauthenticated register so it cannot acquire an owner via `bearer()`. On token and revoke remove cookies and preserve Authorization.
- Extend `isBlockedAuthPath` in `packages/auth/src/index.ts` using URL pathname after removing the exact `/api/auth` prefix. Check aliases on the untrimmed path. Under `/oauth2` allow GET authorize and POST register, continue, consent, token and revoke only. Block organization routes as today, `/admin/oauth2`, `/jwks`, `/.well-known/*` under A and encoded, duplicate-slash or trailing-slash aliases. Return existing 404 JSON `{error:"Not available in version 1"}`.
- Throw typed Better Auth `APIError` for known hook failures. Use JSON `{error,error_description?}` for OAuth failures, with browser channels specified in §4.1. All unmapped database failures (including other constraints, commit or rollback) → 503 JSON `{"error":"temporarily_unavailable"}`. Other unexpected failures → 500 JSON `{"error":"server_error"}`. Suppress details.

### 2.3 POST A/oauth2/register

**Tangow input filter.** Accept unauthenticated JSON. Omitting `client_name` leaves the stored name null. A supplied name must be a nonblank string. Other optional descriptive fields are `client_uri,logo_uri,contacts,tos_uri,policy_uri,software_id,software_version,software_statement`.

- Require `redirect_uris` to be a nonempty string array and restrict `application_type` to web or native when supplied. Apply §2.1’s client authentication table, preserving explicit `none`. Default `grant_types` to both grants for older clients. Explicit lists must include authorization code and no unsupported grants. Only `response_types:["code"]` is supported and defaulted. Optional space-separated `scope` may contain only configured scopes.
- Reject `jwks,jwks_uri,backchannel_logout_uri,backchannel_logout_session_required,post_logout_redirect_uris,skip_consent,subject_type,resources`. Reject any supplied `dpop_bound_access_tokens` other than false or `require_pkce` other than true. Consume `require_pkce` in the filter because the provider option already enforces it. Forward only supported metadata. Ignore other fields including server-assigned IDs, secrets, timestamps, owner, reference and status to prevent clients controlling server state.

**Provider checks.** Dispatch to native DCR. Test the provider’s URI checks and application inference without duplicating them. All callbacks must be absolute, without credentials or fragments. An omitted application type becomes native for any non-HTTP(S) URI or exact HTTP loopback and web otherwise.

- Both accept non-loopback HTTPS. Web rejects HTTP even on localhost. Native also accepts HTTP on exactly localhost, 127.0.0.1 or [::1], and private schemes per `isNativePrivateUseRedirectUri`.
- The provider calls Better Auth core’s `isNativePrivateUseRedirectUri`. Accept a reverse-domain scheme followed by a single slash without authority, or a scheme with a nonempty host and path beginning with `/`. Thus `com.example.app://cb/` passes and `myapp://cb` fails. Reverse-domain requires at least two dot-separated ASCII alphanumeric labels, allowing interior hyphens and starting with a letter. Exclude http, https, ws, wss, file, ftp, mailto, javascript, data, vbscript, blob, about and view-source.

**Provider write.** Insert a fresh `OauthClient` with generated ID, unique `clientId`, timestamps, encrypted nonexpiring secret for confidential clients only, `redirectUris,grantTypes,responseTypes,applicationType,tokenEndpointAuthMethod` and respective descriptive columns `name,uri,icon,contacts,tos,policy,softwareId,softwareVersion,softwareStatement`. The provider stores both configured scopes as the ceiling even for subset registration. No owner, discovery ID, resource links or consent. Absent `requirePKCE` means required.

**Output.** Relay the provider’s 201 no-store JSON with `client_id,client_id_issued_at` (Unix seconds), effective `redirect_uris,application_type,grant_types,response_types,token_endpoint_auth_method`, space-joined stored ceiling `scope`, supplied descriptive metadata and `disabled:false,dpop_bound_access_tokens:false`. Confidential clients also receive `client_secret,client_secret_expires_at:0`.

**Code-only registration.** Keep explicit `grant_types:["authorization_code"]` unchanged. The client can receive and redeem refresh tokens because `clientAllowsGrant` in 1.7.20 implicitly permits refresh for code clients. Issuance still depends on §4.10.

**Errors.** Use 400. Non-JSON, malformed JSON or non-object → `invalid_client_metadata`. Missing, mistyped or invalid `redirect_uris` → `invalid_redirect_uri`. Unsupported scopes → `invalid_scope`. Pass `software_statement` through. The provider accepts any string as opaque metadata without JWT verification and maps other types to `invalid_software_statement`. Default to `invalid_client_metadata`, including unsupported `application_type` or `token_endpoint_auth_method` and other mistyped metadata (descriptive strings except `contacts:string[]`).

## 3. Database invariants

In a temporary project with §2.1’s packages installed, export `auth=betterAuth({plugins:[…]})` from `auth.ts` using §2.1’s exact options. Run `npx auth@1.7.20 generate --config ./auth.ts --adapter prisma --dialect postgresql --output ./generated.prisma --yes`. Expect `OauthClient, OauthResource, OauthClientResource, OauthClientAssertion, OauthConsent, OauthRefreshToken, OauthAccessToken`. Resolve version or configuration drift before merging those seven models and inverse relations into `packages/db/prisma/schema.prisma`. Keep core models, datasource and generator. Generate SQL against a local development database with `pnpm --filter @tangow/db migrate:dev --name mcp_oauth --create-only`, then run `pnpm db:generate`.

Keep all generated columns, names, constraints and indexes except the explicit changes below. Drop no FK. IDs and keys are String, times DateTime, `?` nullable. Grants and both token models already have `id` PK, `createdAt` and String arrays `resources,requestedUserInfoClaims,scopes`. Every FK below uses ON DELETE CASCADE unless marked SET NULL. For `now` use PostgreSQL `CURRENT_TIMESTAMP` inside SQL statements and application `new Date()` elsewhere. Keep provider clocks unchanged and synchronize hosts. The plugin seeds `OauthResource.identifier=R`. Existing outbound MCP data stays separate.

| Record | Generated by 1.7.20 | Tangow changes |
| --- | --- | --- |
| `OauthConsent` | `clientId` → `OauthClient.clientId`, `userId?` → `User.id`, `referenceId?` without FK. Generated `updatedAt`, separate client and user indexes. | Require user and reference. Add unique tuple in §1 order and FK `(referenceId,userId)` → existing unique `SpaceMember(spaceId,userId)`. Add `lastUsedAt?` and required `expiresAt` using `@default(dbgenerated("CURRENT_TIMESTAMP + make_interval(secs => N)"))`, substituting N = §2.1’s `refreshTokenExpiresIn`, even without offline access. Only §4.12 step 2 extends it. |
| `OauthRefreshToken` and `OauthAccessToken` | Same client and user targets (user optional on access only), `referenceId?`, unique String `token`, `expiresAt`, `revoked DateTime?`, `confirmation Json?`, `sessionId?` → `Session.id` SET NULL, indexed `authorizationCodeId String?` without FK. Access adds indexed `refreshId?` → `OauthRefreshToken.id`. Refresh has `rotatedAt?,rotationReplayExpiresAt?,authTime?` and `rotationReplayResponse String?`. | Make both `authorizationCodeId` required and reference `McpOAuthCode.id`. All tokens descend from a code. |
| `McpOAuthSelection` | None | PK `(sessionId,requestKey)`, `sessionId` → `Session.id`, required `spaceId,expiresAt`, nullable `decisionAt`. No space FK so deletion leaves a stale choice. |
| `McpOAuthCode` | None | PK `id`, required indexed `grantId` → `OauthConsent.id`. No Verification FK or separate cleanup. Retain through code consumption until grant deletion. |

Add Prisma relations and inverses for new FKs using lower camel case, plural for lists. Better Auth assigns fresh grant IDs even after deletion.

**Session lifetime**

- At code exchange the provider rejects a missing session or `session.expiresAt < new Date()` (§4.10). Expiry alone never revokes issued tokens or deletes rows. Refresh and MCP lookup need no session. Allow normal expired-session cleanup.
- Whenever Better Auth runs its session deletion hooks, including logout or cleanup, the provider’s `databaseHooks.session.delete.before` snapshots token IDs in its own `WeakMap` keyed by hook context, then by session ID. After SET NULL the matching `after` hook removes the snapshot and sets `revoked` to the current time by ID on all linked access tokens and only those refresh tokens lacking offline access. Keep the rows. Grants and offline refresh survive.
- Test these native hooks. Revocation is best effort with failures logged. No extra trigger.

## 4. Authorization by request

Import `getOAuthProviderState` and `verifyOAuthQueryParams` from the provider. Pass `env.authSecret` as `secret` to §2’s factory and existing `createAuth(prisma:PrismaClient,env:AuthEnv)`. Keep `AuthEnv.secret:string` and `signupsEnabled,signupAllowlist` (each `string | undefined`).

- Use module-private `requests = new AsyncLocalStorage<RequestStore>()`, `requests.run({},handler)` before checks through dispatch and `requests.getStore()` in hooks. Define `RequestStore` with optional verified expiry, claim, pin, checked identifier, credential digest, issuance context `{grantId,clientId,userId,referenceId,authorizationCodeId}` and conflict marker as used below.
- Capture the original Prisma client. Pass the extended client to `prismaAdapter`. Intercept only `verification.create`, `oauthConsent.create`, `oauthRefreshToken.create` and `oauthAccessToken.create`. Call `query(args)` once except where a transaction on the original client replaces it.

**Scope table.** Require `tangow:configure` in each scope set below. Use the first applicable failure. Registration sets a ceiling only (§2.3).

| Check | Scope set | If missing |
| --- | --- | --- |
| Authorize before provider dispatch | Requested or defaulted scopes | 400 JSON `invalid_scope` |
| Refresh before provider dispatch | Explicit `scope` only | 400 JSON `invalid_scope` |
| Code exchange or refresh after identity and coverage checks | Effective scopes, including inherited scopes | 400 JSON `invalid_grant` |
| Grant lookup after identity and coverage checks | Access row’s scopes | Return `{status:403}` |

### 4.1 GET A/oauth2/authorize

- **Input.** Query `client_id,redirect_uri,response_type,code_challenge,code_challenge_method`. Optional `state,scope,resource,prompt`.
- **Checks.** Use `URLSearchParams.getAll`. First failure wins in listed order (resource, scope, then other inputs). Default absent `scope` to the full configured scope list and absent `resource` to R. Silently drop unlisted inputs (including `login_hint,nonce,max_age`) unless explicitly rejected below, even if an ignored key repeats. Forward listed inputs with defaults applied.
  - For a supplied `resource` require exactly one value equal to R.
  - For a supplied `scope` require exactly one value. Split on ASCII spaces, discard empty pieces, deduplicate and use §2.1 order. Reject unconfigured scopes. Apply §4’s scope table and forward space-joined.
  - Reject duplicate listed inputs, empty state, any supplied `prompt` except exactly `consent` or `none` (no combinations), `dpop_jkt` and reserved `sig,exp,ba_iat,ba_param,ba_pl`.
  - Leave `response_type=code` validation to the provider. It verifies enabled client, registered callback, scope, resource and S256 PKCE before post-login. Native HTTP loopback matching allows a different port.
- **Writes.** With a session run §4.3. Otherwise none.
- **Output.** Redirect to login without a session or to §4.3’s destination. Client callbacks carry code or error, supplied state and `iss=A`.

**Browser response channels.** For authorize and resumptions, redirects are 200 JSON `{redirect:true,url}` for fetch (GET with `Sec-Fetch-Mode: cors` or Accept containing `application/json`, plus all browser POSTs below), otherwise 302 Location. Callback requires a provider-verified destination. Local uses the same redirect format to `W/oauth/error` (200 JSON on fetch). JSON errors never redirect. Stop at first failure in mount, provider and hook execution order.

| Failure | Channel and error |
| --- | --- |
| Mount rejects a supplied resource or scope, including duplicates | 400 JSON `invalid_target` or `invalid_scope` respectively, even on navigation |
| Any other explicit authorize input rejection above | 400 JSON `invalid_request` even on navigation |
| Provider cannot verify client or callback, including on an error path | Local. Do not expose provider details on the page. |
| Supplied non-code response type with verified callback | Callback `unsupported_response_type` in fragment for types containing token or id_token, otherwise query |
| Missing response type or invalid PKCE | Callback `invalid_request` |
| Provider independently rejects scope or resource after mount checks (e.g. narrower stored client policy) | Callback `invalid_scope` or `invalid_target` |
| `prompt=none` without a session | Callback `login_required` |
| `prompt=none` needs a picker, including zero eligible spaces | Callback `interaction_required` |
| `prompt=none` needs approval after selection | Callback `consent_required` |
| Deny | Callback `access_denied` |
| Tangow selection, claim or pin conflict, including a decided or ineligible choice even with `prompt=none` | Local on navigation, 409 JSON `invalid_request` on fetch. These failures never request interaction. |
| Pre-dispatch Q, session, enabled-client or phase failure, or ordinary sign-in error | JSON with the step’s status and code. No callback. |
| Origin, body limit, throttling or storage errors | Direct HTTP 403, 413, 429 or 503 respectively. No redirects, including on 500. |

For a hook conflict mark the request store before throwing. The wrapper translates that specific failure to the channel above, including when Better Auth converts the exception into a response. Never redirect an arbitrary 409.

**Signed browser transport for §§4.2–4.8**

1. On login, picker and consent redirects the provider puts the authorization fields directly in the page URL query. It adds Unix expiry `exp` in seconds and `ba_iat` in milliseconds. Only the consent redirect adds `ba_pl=<session.id>`, even after automatic selection. The provider appends repeated signed names `ba_param`, signs the query and appends `sig`.
2. Pass Q unchanged as JSON string `oauth_query` on POST or as one URL-encoded `oauth_query` value on GET. On space save, Continue and consent require a JSON object with nonempty string `spaceId`, literal `postLogin:true` or boolean `accept` respectively. Wrong media type, malformed JSON or missing or invalid operation fields → 400 `invalid_request` before Q validation. Ignore extra fields.
3. Before dispatch require `await verifyOAuthQueryParams(Q,secret)` (400 `invalid_signature` if Q is absent, repeated on GET, non-string, invalid or expired). Retain `exp` in the request store. After login require a cookie session (401 `unauthorized`) and enabled client (409 `invalid_request`). Apply the phase rules below before dispatch.
4. The provider strips `sig,exp,ba_iat,ba_pl` before exposing the query string via `(await getOAuthProviderState())?.query`. Ignore residual `ba_param`. Send browser POSTs with `Accept: application/json` and follow only the redirect shape above.

**Phase rules.** Read `new URLSearchParams(Q).getAll("ba_pl")` from verified Q. No values means pre-consent. Exactly one value matching the current session ID means consent. Return 409 `invalid_request` for any other marker, phase mismatch or helper GET without exactly one recognized `step`. Q alone cannot distinguish the three pre-consent operations. The route and, for helper GETs, `step` select the required rule.

| Rule | Request | Required phase |
| --- | --- | --- |
| Sign-in phase rule | Email sign-in with Q | Pre-consent |
| Picker phase rule | Helper GET with `step=space` or space save POST | Pre-consent |
| Continue phase rule | Continue POST | Pre-consent |
| Consent phase rule | Helper GET with `step=consent` or consent POST | Consent |

### 4.2 POST A/sign-in/email

- **Input.** In `apps/web/src/App.tsx` detect the presence of `sig` in `/sign-in`’s `location.search` before ordinary signed-in navigation. Without it keep normal routing. With it show the form even with a session. Give `AuthPage` in `apps/web/src/pages/Auth.tsx` the entire raw Q, even alongside unrelated parameters. Do not honor `next` or reconstruct Q. Post `{email,password,oauth_query:Q}` to A.
- **Checks.** Apply §4.1’s sign-in phase rule. Keep ordinary email verification policy. No other login method is configured.
- **Writes.** Better Auth sets the cookie. The provider’s built-in after hook resumes authorize under that session.
- **Output.** Follow this POST’s §4.1 JSON redirect without another authorize request. Keep this route mounted through session refetch.
- **Errors.** Use §7 for terminal errors, ordinary sign-in handling otherwise. Open sign-up and password reset in a new tab without Q. Verification email links also omit Q. Return to the original tab to sign in or restart if lost or expired.

### 4.3 Provider transition after authentication or Continue

**Input.** `postLogin.shouldRedirect({headers,user,session,scopes,isContinuation})` runs after callback verification. **Initial authorization** is this hook’s first pass on direct authorize with a session or on resumption after sign-in (`isContinuation=false`). Only Continue sets `isContinuation=true`. Always check the saved choice independently.

**Checks.** Build one key from these sources. Never reconstruct a resumed authorization from the POST URL.

| Caller | Authorization fields |
| --- | --- |
| `shouldRedirect` and `consentReferenceId` | Parse `(await getOAuthProviderState())?.query` as URLSearchParams. Better Auth sets it even on a direct GET without Q. |
| Browser helpers and pre-dispatch checks | Parse verified Q as URLSearchParams. |
| Verification hook | Read the object `JSON.parse(data.value).query` directly. |

For every source use its decoded `client_id,redirect_uri,code_challenge,state,scope,resource`. Use the actual callback port. Normalize `scope` as in §4.1 into the array `sortedScopes`, check the sole resource equals R, and compare hook `scopes` when present as a set. The provider handles `prompt` and may remove it. Exclude it and signing fields from the key.

`requestKey = H(JSON.stringify([client_id, redirect_uri, code_challenge, state ?? null, sortedScopes, R]))`

A **valid choice** matches the session ID and request key, has `expiresAt > now` and `decisionAt IS NULL` and names an eligible space. Only the Allow POST that acquired a claim in §4.8 may finish against it.

**Writes.** A direct authorize GET with a session first deletes that session’s expired choices. Treat a deleted row as absent even for `prompt=none`. On signed resumptions keep expired rows and reject them. Never replace a stale choice. Retain rows until cleanup or session deletion. On insertion conflict reread the row and apply the same checks.

| State at `shouldRedirect` | Action |
| --- | --- |
| Existing invalid row, including a decided unexpired row even on a new GET | Reject. Never overwrite it. Restart with a fresh PKCE challenge to change the key. |
| Valid choice | Return false. |
| Continue without a choice | Reject. |
| Initial authorization without a row, exactly one eligible space | Insert it and return false even with `prompt=none`. Automatic selection needs no interaction. |
| Remaining initial requests (zero or multiple eligible spaces) | Return true without writing. Provider uses §4.1’s picker-required callback for `prompt=none`, signed picker otherwise. |

On insert use `new Date(Number(exp) * 1000)` from verified Q for both automatic selection after sign-in and manual picker POST. Only automatic selection on a direct GET without Q uses now plus `selectionLifetime` seconds. A later consent Q never changes that expiry. Require both the saved choice and the current Q to be unexpired on signed resumptions with a choice.

**Output.** Returning false proceeds inline. After selection, `prompt=consent` forces signed consent even with full coverage, deferring the reference hook until Allow. Otherwise the provider calls `postLogin.consentReferenceId({user,session,scopes})` before looking up consent.

Every reference call requires a valid choice or this request’s Allow claim. Clear any pin and delete the tuple’s expired grant by ID where `expiresAt <= now` before lookup. This includes the first Allow call under `prompt=consent`, before provider `findConsent` and insert/update. Before returning the space ID, set this request’s pin only if a live grant covers the requested scopes.

```ts
{grantId, clientId, userId, referenceId: spaceId, sessionId,
 requestKey, scopes: sortedScopes, resources: [R]}
```

For the lookup following `shouldRedirect`, reuse covering consent by issuing a code (§4.9) without setting `decisionAt`. If coverage is missing, require approval.

**Errors.** Missing provider query, resource or scope disagreement, invalid existing choice or missing required choice → selection conflict under §4.1. Reject before asking for interaction.

### 4.4 GET A/mcp/authorization (picker)

- **Input.** Query `step=space&oauth_query=<encoded Q>`.
- **Checks.** Apply §4.1’s picker phase rule. If a selection exists, require a valid choice.
- **Writes.** None.
- **Output.** 200 `{clientName,spaces:[{id,name}],selectedSpaceId:string|null}`. Return the raw registered name or null for both picker and consent. Share one response schema with consent. The picker ignores `clientName`. List all eligible spaces by name then ID (both ascending, PostgreSQL C collation). Initially select none, or the saved ID on reload. Render the empty list per §7.
- **Errors.** Stale or decided selection → selection conflict.

### 4.5 POST A/mcp/authorization/space

- **Input.** JSON `{oauth_query:Q,spaceId}` from picker.
- **Checks.** Apply §4.1’s picker phase rule. Check current eligibility.
- **Writes.** Insert the immutable choice under §4.3, resolving key conflicts against the saved row. Only a valid same-space retry succeeds.
- **Output.** 200 `{ok:true}`. One picker click saves first, then the UI keeps that choice selected and posts §4.6 on success.
- **Errors.** Changed, stale or ineligible choice → selection conflict.

### 4.6 POST A/oauth2/continue

- **Input.** JSON `{postLogin:true,oauth_query:Q}` from picker.
- **Checks.** Apply §4.1’s Continue phase rule. Require a valid choice before dispatch.
- **Writes.** Provider resumes §4.3 with that selection.
- **Output.** JSON redirect to signed consent or client callback.
- **Errors.** Missing, expired or decided choice → selection conflict.

### 4.7 GET A/mcp/authorization (consent)

- **Input.** Query `step=consent&oauth_query=<encoded Q>`.
- **Checks.** Apply §4.1’s consent phase rule and require a valid choice.
- **Writes.** None.
- **Output.** Same 200 shape as picker, with only the chosen space and its ID.
- **Errors.** Account change, invalid choice or reload after either decision → selection conflict.

### 4.8 POST A/oauth2/consent

- **Input.** JSON `{accept:boolean,oauth_query:Q}`.
- **Checks.** Apply §4.1’s consent phase rule and require a valid choice before claiming.
- **Writes.** One conditional UPDATE sets `decisionAt=now` where session, key and space match, `expiresAt > now` and `decisionAt IS NULL`. Include EXISTS checks for current eligibility and the enabled client in that statement. Require one row. Save the returned `sessionId,requestKey,spaceId,decisionAt` as this request’s claim, then dispatch to the provider.
  - **Deny.** The provider returns before grant lookup. Existing grants stay unchanged even for different requested scopes.
  - **Allow.** Both reference calls repeat the session, key, expiry and eligibility checks. Replace the null check with an exact match on all four claim fields, including the non-null timestamp.
  - The first call supplies the tuple’s space. The provider inserts or updates consent. Its update writes only `scopes,resources,requestedUserInfoClaims,updatedAt`. Tangow’s `expiresAt,lastUsedAt` are outside the provider schema, so no update hook is needed. In-place approval keeps the ID and expiry even near expiration. Narrower scopes immediately invalidate broader credentials through coverage checks.
  - On `oauthConsent.create` pass through the insert unchanged and return its result, mapping only the tuple conflict below.
  - The provider removes the consent prompt and resumes authorize with `postLogin:true` because the signed session marker matches. It skips `shouldRedirect` entirely, so there is no `isContinuation` value or picker. The second reference call sets the §4.3 pin from the persisted grant even on first approval.
  - Claim, grant write and code transaction commit separately. Later failures never reopen a decision.
- **Output.** JSON redirect to the callback with the code or denial per §4.1. Closing without submitting makes no decision.
- **Errors.** Failed claim, stale choice or competing tuple insert (Prisma P2002 at `oauthConsent.create`) → claim conflict.

### 4.9 Issue the code internally

- **Input.** The provider generates a code with lifetime `codeExpiresIn` and calls `databaseHooks.verification.create.before(data,ctx)` with `data.identifier=H(code)`. Only handle parsed `data.value` tagged `type:"authorization_code"`. Leave other verifications alone.
- **Checks.** Require the final §4.3 pin. Compare `value.query.client_id`, `value.userId`, `value.referenceId` and `value.sessionId` to the pin’s client ID, user, space and session. Compare normalized `value.query.scope` to `pin.scopes` and singular `value.resource` (array) to `pin.resources`. Require the key recomputed from `value.query` to equal `pin.requestKey`. Neither key nor grant ID is a provider field. Record the checked identifier alongside the pin and return `undefined`. Throw on failure because returning false only skips insertion. This hook never writes to the database.
- **Writes.** Better Auth now calls its adapter once. The Prisma query extension on `verification.create` reads the tag from `args.data.value` and requires the stored identifier to match `args.data.identifier` for codes. In one transaction on the original client use `INSERT … SELECT` for `McpOAuthCode(id=data.identifier,grantId=pin.grantId)` conditional on live coverage for the pinned ID and tuple, current eligibility and enabled client in the same statement. Require one row or raise pin conflict, then return `tx.verification.create(args)`. Do not also call `query(args)`. Roll back both on failure.
- **Output.** Only after commit return the callback code. The provider consumes by this digest and copies it into both token tables’ `authorizationCodeId` through all rotations.
- **Errors.** Missing or mismatched approval or FK violation on `McpOAuthCode.grantId` → pin conflict under §4.1 without code.

### 4.10 POST A/oauth2/token (code)

**Token and revoke**

- **Tangow checks, first failure wins.** Require `application/x-www-form-urlencoded` with valid percent escapes and UTF-8. Apply §2.2’s reserved-field rule. Reject duplicate token-endpoint `resource` (400 `invalid_target`), then duplicate refresh `scope` (400 `invalid_scope`), then other duplicates. Reject Authorization alongside `client_id` or `client_secret`. Always reject `client_assertion`, `client_assertion_type` and DPoP headers. Default these failures to 400 `invalid_request`. Drop unlisted keys last.
- **Provider checks.** Apply §2.1 credentials. With otherwise complete forms, missing credentials → 400 `invalid_request` at token, 401 `invalid_client` at revoke. Form `client_id` alone attempts public authentication. For confidential clients this fails with 400 `invalid_client`. Other authentication failures → `invalid_client`, 401 with `WWW-Authenticate: Basic` for attempted Basic, otherwise 400.

**Both token grants**

- **Tangow checks.** Validate supplied `resource` per §4.1 (400 `invalid_target`), otherwise let the provider inherit it. Save H(code) or H(refresh_token) before dispatch without querying storage. Defer Tangow’s refresh lookup to §4.12 after provider authentication.
- **Provider checks.** Missing `grant_type` → 400 `invalid_request`, unsupported → 400 `unsupported_grant_type`.
- **Tangow errors.** For the two missing-user cases below match `error` and `error_description` exactly on that grant’s 400 JSON from `auth.handler`. Return 400 `{error:"invalid_grant"}`.

**Code exchange**

- **Input.** Form `grant_type=authorization_code`, `code,redirect_uri,code_verifier`. Every code binds the callback including actual loopback port.
- **Tangow checks.** Reject any `scope` with 400 `invalid_request` because the provider ignores it.
- **Provider checks and writes.** Require code, authenticate the client, consume Verification once by H(code), then check client binding, callback, resource, scopes, PKCE, user and issuing session. A wrong verifier or missing bound callback spends the code. On replay attempt to delete both token types by `authorizationCodeId`.
- **Provider output.** Issue under §4.12 with verified scopes, including refresh exactly for `offline_access`.
- **Provider errors.** Missing code, callback or verifier → 400 `invalid_request`, as does §3’s session failure (`error_description:"session no longer exists"`). Invalid, expired, spent or other-client code, mismatched callback or wrong verifier → 400 `invalid_grant`. Missing user → `invalid_user`, `error_description:"missing user, user may have been deleted"` before normalization above.

### 4.11 POST A/oauth2/token (refresh)

- **Input.** Form `grant_type=refresh_token`, `refresh_token` and optional `scope`.
- **Tangow checks.** Apply §4.10’s shared rules. Normalize explicit `scope` per §4.1 and apply §4’s scope table.
- **Provider checks.** Authenticate, find `OauthRefreshToken.token=H(refresh_token)`, check ownership, expiry, resource and scope subset (inherit if omitted), handle replay, then load the user.
- **Provider writes.** Replay of a revoked refresh reaching this check invalidates all refresh families and linked access tokens for this client and user across spaces. Grants survive.
- **Provider output.** Issue under §4.12. Rotate if old or effective scopes include `offline_access`. Dropping it produces one narrowed replacement, reusable for access alone until expiry or revocation. It cannot regain offline access.
- **Errors.** Unsupported scopes or expansion → 400 `invalid_scope`. Provider returns 400 `invalid_request` for missing refresh, 400 `invalid_grant` for unknown, foreign, expired or replayed refresh. Missing user → `invalid_request`, `error_description:"user not found"` before §4.10 normalization.

### 4.12 Issue tokens internally

- **Provider call.** Invoke Tangow’s `customTokenResponseFields({grantType,user,scopes,metadata,verificationValue})` after validation and before any rotation. It supplies effective scopes but no refresh row or client argument.
  - **Tangow code source.** Use `verificationValue`, the parsed §4.9 object. Read client from `query.client_id`, scopes from normalized `query.scope`, user and space from `userId,referenceId` and resources from singular `resource` (array). Use saved H(code) as the binding ID. No token exists, so skip the token confirmation check.
  - **Tangow refresh source.** Reload the unexpired, unrevoked refresh row where `token` equals the saved digest. On both token tables use `clientId,userId,referenceId,resources,scopes,confirmation` and binding ID `authorizationCodeId`.
- **Tangow checks shared with MCP.** Follow the binding to the live grant by ID. Require exact non-null tuple agreement, enabled client, eligibility, matching user, exactly `[R]` on the source and, for token rows, null `confirmation`. Require grant coverage of both original source and effective scopes. The grant limits rights and never supplies missing scopes.
  - Reject absent users and messaging identities via `isMessagingEmail` in `packages/core/src/signup-policy.ts` (trimmed lowercase address ends in `@messaging.invalid`).
  - Move `resolveSignupPolicy(prisma: Pick<PrismaClient, "deploymentSettings">, env: Pick<AuthEnv, "signupsEnabled" | "signupAllowlist">): Promise<{enabled:boolean,allowlist:string[]}>` unchanged from `packages/auth/src/index.ts` to sibling `signup-policy.ts`. Import `AuthEnv` as a type. Re-export from `index.ts` and retain callers (email sign-up/sign-in, `findSession`, session creation). Issuance and §5 import it directly and await it with Prisma and the two environment fields.
  - If `DeploymentSettings["default"]?.signupPolicyInitialized` is true, use both stored values. Otherwise use `signupPolicyFromEnv` (only `"false"` or `"0"` disables signup). Both split allowlists on commas, trim, lowercase and drop blanks. For existing members only a nonempty effective allowlist plus `!user.emailVerified` fails this check. Verified users pass even outside the list and with registration closed. Registration and bootstrap rules stay unchanged.
- **Tangow issuance check.** Apply §4’s scope table after identity and coverage. Save the checked grant ID, tuple and binding ID as §4’s issuance context and return `{}`. The hook writes no tokens.
- **Provider writes and Tangow extensions.** After the hook each step commits separately in order.
  1. **Provider.** On rotation `incrementOne` sets `revoked` and `rotatedAt` on the old ID only where `revoked IS NULL`. The Prisma adapter returns the updated row, or null on P2025 (no match). Null makes the provider throw 400 `invalid_grant`. Other database exceptions propagate as failures, never as null.
  2. **Provider.** Insert each new refresh with expiry at issuance plus `refreshTokenExpiresIn`. There is no absolute cap. Without a refresh insert, access can end at the existing grant expiry before the access token expires.
     **Tangow.** Intercept every `oauthRefreshToken.create` via §4.9’s Prisma extension. In one transaction on the unextended client run `tx.oauthRefreshToken.create(args)` and require the returned `authorizationCodeId` to match the issuance context and still link to its live grant ID and tuple. Update that ID and tuple where `expiresAt > now` to `expiresAt=GREATEST(expiresAt,newRefresh.expiresAt)`. Require one match or roll back both. Return the newly created refresh row to the provider.
  3. **Provider.** Set `refreshId` to step 2’s returned row ID or leave it unset if no refresh was issued. **Tangow.** On `oauthAccessToken.create` the extension passes the insert through unchanged and returns its result, mapping only the binding FK failure below.
- **Provider output.** 200 no-store JSON `{access_token,token_type:"Bearer",expires_in,expires_at,scope,refresh_token?}`. The provider computes `expires_in=exp-iat` from §2.1, `expires_at` is Unix seconds, `scope` space-joins effective scopes. Include `refresh_token` only after step 2.
- **Tangow error mapping.** Failed grant checks, lost rotation, zero matched grants or P2003 on either token’s `authorizationCodeId` → 400 `invalid_grant` after clean rollback of that step. §2.2 applies otherwise. Storage failures take precedence over grant errors. Withhold both tokens on failure. Earlier commits stand, including old-token revocation and any committed refresh extension. Losing the response undoes nothing. Restart authorization.

### 4.13 POST A/oauth2/revoke

- **Input.** §4.10 form with `token` and optional `token_type_hint` ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html)).
- **Tangow checks.** Use `decodeBasicCredentials` and `stripAccessTokenAuthorizationScheme` from `better-auth/oauth2`. If no client ID can be decoded, skip ownership lookup and leave `token` untouched for §4.10 authentication errors. Otherwise compare the Basic or form ID with the refresh owner at `H(stripAccessTokenAuthorizationScheme(token))` for any supplied token (form-decoded, regardless of hint).
  - Trim the value, strip one case-insensitive Bearer or DPoP prefix matching `/^(?:Bearer|DPoP)\s+(.+)$/i` and trim capture 1. Without a match hash the trimmed whole string (original if entirely whitespace). Preserve case, never strip twice.
  - For a known foreign refresh replace only `token` with `!` before dispatch. Both token types match `[A-Za-z]{32}`. This prevents refresh replay handling before ownership checks. Never replace access tokens.
- **Provider checks.** Authenticate. A recognized hint restricts lookup to that type, otherwise try access then refresh. Check access ownership before deletion.
- **Provider writes.** Delete an owned access row or mark an owned refresh revoked then separately delete access rows linked by `refreshId`. A matching previously revoked refresh invokes §4.11 replay handling even after voluntary revocation. Once deleted it is unknown. Unknown and foreign tokens change nothing.
- **Provider output.** 200 empty including unknown and foreign tokens.
- **Provider errors.** Missing or zero-length token → 400 `invalid_request`. Whitespace alone passes through as an unknown token.

## 5. Grant contract

Implement this synchronous factory in `packages/auth/src/mcp-grants.ts` and re-export the factory and types through `@tangow/auth`. The two methods and metadata URL belong to its result.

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

In `apps/api/src/app.ts` add `mcpGrants?: McpGrants` to `createApp` overrides and destructure it before merging environment settings. Bind `const grants = mcpGrants ?? createMcpGrants(prisma, env)` once at startup for the resource server. The factory uses `new URL(config.authUrl).origin` as O, binds R and the policy settings, and sets `resourceMetadataUrl` to O + `"/.well-known/oauth-protected-resource/mcp"`. A test double can implement the interface directly.

Pass the raw opaque bearer value to `resolveMcpGrant`. Resolve afresh from storage. Return refusals as values. Unavailable storage or policy → 503. Otherwise check 401 before 403, including revoked grants without scope. The consumer treats unexpected throws or rejections as 503.

| Result | Condition |
| --- | --- |
| `{status:401}` | No `OauthAccessToken.token=H(token)`, expired, revoked or any §4.12 identity or coverage failure using that row’s own scopes. |
| `{status:403}` | Required scope check fails under §4’s scope table. |
| `{status:503}` | Storage or policy lookup unavailable. |
| `{status:200,grantId,userId,spaceId,email,isDeploymentOwner}` | Admitted. Use the linked grant ID, exact membership and its user, with string IDs and email. The boolean compares `DeploymentSettings["default"].ownerUserId` to the user ID. |

Use `packages/db/prisma/schema.prisma` for model fields. Avoid `requireMembership` in `packages/db/src/scope.ts` because it can fall back to another space. A request admitted before revocation may finish. Later lookups must see the revocation.

`recordMcpUse` advances `lastUsedAt` monotonically to server time by ID alone. Ignore missing rows and accounting failures so they cannot affect an admitted response.

## 6. Account revocation

Add `oauthGrants` to `appContract` in `packages/contracts/src/rpc.ts` and `authed` in `apps/api/src/router.ts`. Require the existing RPC session actor, from the app cookie or an app session bearer via `sessionHeaders` in `apps/api/src/app.ts`. An OAuth access token alone cannot authenticate RPC (`UNAUTHORIZED`). RPC needs some membership to construct the actor. Scope both procedures by user regardless of active space, without `resolveMcpGrant`.

- `oauthGrants.list()` takes no input and returns `{id:string,clientName:string|null,spaceId:string,spaceName:string,lastUsedAt:string|null}[]` for the actor user’s unexpired grants on eligible spaces across the account, even for disabled clients or unexpected resources. One row per grant ID. Re-registration creates an independent identity even with identical metadata. Sort in PostgreSQL by last use descending (null last), then raw client name (null as empty), space name and grant ID using §4.4’s ascending text order and collation. Serialize timestamps as ISO strings.
- `oauthGrants.revoke({grantId:Id})` uses `Id` (nonempty string schema in `packages/contracts/src/ids.ts`) and deletes by ID and actor user ID, cascading per §3. Return `{ok:true}` even for absent or foreign IDs. No owner override. This deletion never invokes provider replay handling. Preserve sibling grants and their tokens.

## 7. Screens and copy

- `apps/web/index.html`. Put `<meta name="referrer" content="no-referrer">` before assets to protect signed queries from the first browser request.
- `apps/web/src/App.tsx`. Route picker, consent and local error outside the signed-in shell. Login, picker and consent take Q from `location.search.slice(1)`. The error page ignores its query. Keep sign-in in `apps/web/src/pages/Auth.tsx` (§4.2).
- `apps/web/src/pages/onboarding-screen.tsx`. Reuse this layout with Quiet tokens from `docs/design-system.md` and Button, OptionTile, SettingRow, AlertDialog and Shimmer from `packages/ui-web/src`.
- `apps/web/src/pages/settings-sections.ts`. Add `connected-apps` after Providers in `ACCOUNT_SETTINGS_SECTIONS` and register its label and Lucide Plug icon in `SETTINGS_NAV`. The palette in `apps/web/src/pages/shell/command-palette.tsx` already reads this list via `accountSettingsSections()`.
- `apps/web/src/pages/SettingsOverlay.tsx`. Render the Connected apps panel under Settings → Account.

Format ISO last use via `Intl.DateTimeFormat(i18n.locale || "en",{dateStyle:"medium",timeStyle:"short"})` in the device zone using `i18n` from `@lingui/core`. Escape client and space names as plain text. No remote logos. Extract English UI strings with `pnpm --filter @tangow/web intl:extract` and use the existing English fallback pending translations. Protocol text stays English.

Show a skeleton while loading, disable controls while submitting, focus the heading on entry and announce and focus inline errors. After cancel focus the invoking button, after success the refreshed list or empty state. Use picker and consent headings as document titles.

A §4.1 JSON redirect from a POST carrying Q confirms server verification. Parse `url` with `new URL(url)` without base or credentials. Allow exact W origin with exact path `/sign-in`, `/oauth/space`, `/oauth/consent` or `/oauth/error`. Otherwise match protocol, authority (including actual port) and path against Q’s `redirect_uri`, including §2.3 private schemes. Require its original query pairs alongside provider response fields. Navigate to the returned `url` unchanged, never to a reconstructed URL.

| Context | Exact text and interaction |
| --- | --- |
| Picker | “Choose a space” · selection per §4.4 · “Continue” disabled without selection. For duplicate names only, render “{spaceName} ({spaceId})” with the full ID. |
| No choices | “You don’t have access to a space.” No action. |
| Consent | “Allow {clientName} to configure {spaceName}?” · “Can read, create, and update bots, groups, routines, and skills.” · “Deny” · “Allow” |
| Missing client name | Substitute “Unnamed app” for every null or blank `{clientName}`, including visible names, accessible labels and dialogs. Blank names are rejected at registration. |
| OAuth terminal failure | “Start again from your connected app.” Hide actions. Use as the sole heading and title on `/oauth/error`. Else show inline without navigation for unusable redirects, OAuth sign-in `invalid_signature`, `invalid_request` or 409, any failed Continue, Allow or Deny, and every picker or consent failure outside the retry row below. Restart with fresh PKCE. Committed grants remain reusable. |
| OAuth network error, 429 or 5xx on picker GET, consent GET or picker save only | Show “Couldn’t reach Tangow.” inline above “Retry”, which repeats the request unchanged. Keep the picker selection during retry. Disable Retry until the Retry-After delay in seconds or HTTP date passes. With no valid future delay allow immediate retry. |
| Navigation and panel | “Connected apps” · one row with client above space, unlabelled date or “Never used” beside them · “Revoke” with accessible name “Revoke access for {clientName} in {spaceName}” |
| Connected apps empty or load failure | “No connected apps.” or “Couldn’t load connected apps.” · “Retry” |
| Connected apps confirmation | “Revoke access for {clientName} in {spaceName}?” · “Cancel” · “Revoke”. Refresh without toast on success. On failure retain row and dialog, show “Couldn’t revoke access.” and allow retry. |

## 8. Acceptance and delivery

Automate offline with fake data. The following dependencies were verified in `@better-auth/oauth-provider` 1.7.20. Locations use the installed `dist/` files, with P = `authorize-D1IhxxSO.mjs`, U = `utils-1HE9Yyl1.mjs` and QF = `version-CJ2ytawv.mjs`. Companion packages below are also 1.7.20. For each row add a regression test against the real provider that fails on a change in the stated behavior. Exercise HTTP, hooks and stored rows, without importing private bundles or matching their source text.

| Verified location | Required assertion |
| --- | --- |
| P `oauthProvider.init, seedResourcesOnce, buildAuthServerMetadata, authServerMetadata, oauthProviderAuthServerMetadata`, U `getSupportedAuthMethods` | Seed R. Compare raw method lists with the explicit projection and check discovery endpoints. |
| P `oauthProvider.rateLimit`, `better-auth/dist/context/create-context.mjs` `createAuthContext` and `better-auth/dist/api/rate-limiter/index.mjs` `resolveRateLimitConfig, rateLimitResponse` | Exercise production defaults with Vitest fake time, including the shared bucket and retry headers. |
| P `registerEndpoint, clientRegistrationRequestSchema, applyOAuthClientRegistrationDefaults, checkOAuthClient, persistOAuthClientRegistration, schemaToOAuth`, U `storeClientSecret` | Check default and explicit grants and methods, ceiling, opaque software statement, secret storage, 201 payload and no-store header. |
| P `resolveDynamicRegistrationDefaultApplicationType, validateClientRedirectUri, findRegisteredRedirectUri`, `@better-auth/core/dist/utils/redirect-uri.mjs` `isNativePrivateUseRedirectUri` | Check both private forms, bare authority rejection, host and loopback port rules. |
| P `schema, backchannelLogoutPlansByContext, prepareBackchannelLogoutPlan, applyBackchannelLogoutPlan` and `oauthProvider.init` session hooks | Check generated columns and FK actions on PostgreSQL, then logout with linked access, offline and narrowed refresh rows. |
| P `authorizeEndpoint, authorizeRedirectOnError, resolveTrustedRedirectUri, handleRedirect, deriveResponseMode, formatErrorURL, getErrorURL, getIssuer`, U `isPKCERequired`, `@better-auth/core/dist/utils/fetch-metadata.mjs` `isBrowserFetchRequest` | Check callback validation and navigation versus fetch behavior. Verify state, issuer, PKCE and all silent branches. |
| P `redirectWithPromptCode, signParams, oauthProvider.hooks, getOAuthProviderState`, QF `canonicalizeOAuthQueryParams, setSignedOAuthQueryParameterNames`, U `verifyOAuthQueryParams` | Assert signed fields, expiry, phase, restored query and sign-in cookie resumption. |
| P `continueEndpoint, postLogin, consentEndpoint, authorizeEndpoint`, U `getConsentReferenceId, findConsent` | Trace calls and arguments on Continue, reuse, Allow and Deny. Assert the consent update field set and unchanged grant ID and timestamps specific to Tangow. |
| P `redirectWithAuthorizationCode, verificationValueSchema, checkVerificationValue`, `better-auth/dist/db/with-hooks.mjs` `createWithHooks` | Capture tag, query, user, session, reference, resource array and digest before insertion. Assert throw prevents issuance and success inserts once. |
| U `defaultHasher, storeToken, getStoredToken, extractClientCredentials, validateClientCredentials, clientAllowsGrant` | Independently compute H for the code and both tokens. Check authentication failures and public code-only registration through exchange, refresh and revoke. |
| P `handleAuthorizationCodeGrant, revokeTokensIssuedForAuthorizationCode, handleRefreshTokenGrant, invalidateRefreshFamily` | Check when a code is consumed, missing user and expired session responses, replay deletion and its precise scope. |
| P `resolveResourcePolicy, resolveResourceGrantIssuance, createUserTokens, createRefreshToken, createOpaqueAccessToken` | Trace customization before writes, effective scopes, lifetimes, token alphabet and length, insertion order, response and binding IDs through narrowing and rotation. |
| P `createRefreshToken` and `@better-auth/prisma-adapter/dist/index.mjs` `incrementOne` | Race conditional updates. Distinguish no match from storage failure and check extension on initial refresh, rotation and no-refresh exchange. |
| P `revokeEndpoint, revokeOpaqueAccessToken, revokeRefreshToken`, `@better-auth/core/dist/oauth2/dpop.mjs` `stripAccessTokenAuthorizationScheme, parseAccessTokenAuthorization` | Assert ownership and replay order. Exercise foreign active and revoked rows with raw, prefixed, mixed-case and whitespace inputs. |

**End-to-end criteria**

1. Exercise aliases, HEAD and other methods, Origin, CORS, credential isolation, body-error precedence and distinct same-site O and W. Assert Caddy matchers and order from both files without running Caddy. Exercise both Vite maps with local discovery routes. Leave other well-known routes intact.
2. Register a native HTTP loopback client with explicit `none`. Assert no secret. Complete S256 with login and with an existing cookie, redeem and refresh with client ID alone, then revoke access and refresh. Repeat with confidential HTTPS clients using each secret method.
3. Exercise zero, one and several spaces, explicit prompts, tampered Q, wrong phases, two tabs with different challenges, decided versus expired keys, concurrent Allow, account changes and re-registration. Assert no second picker or duplicate Verification after Allow.
4. Use isolated PostgreSQL with `VERIFY_DATABASE=1`, `DATABASE_URL` and `createDb` as in `packages/testkit/src/tangow-setup.postgres.test.ts`. Test migration, constraints, expiry without offline access, forced consent before and after expiry, changed eligibility or disabled client at claim and code insert, rollback, narrowed or omitted scopes and surviving writes.
5. Exercise the grant contract directly. Cover cross-space replay and linked tokens, foreign clients and users, repeated and account revocation, stale credentials after reapproval, session expiry versus deletion, lost membership, rejoining, space/user deletion, both policy sources, verified and unverified members outside a nonempty list, non-null confirmation, last use and §6 ordering.
6. In Playwright register a public client with a temporary HTTP loopback listener. Use S256 to approve and exchange, then list and revoke. Check denial, automatic selection, duplicate space names and retry behavior. Capture picker, consent and settings at desktop and 390×844 via `captureScreenshot`.

**CHANGELOG.** Defer the single product entry to slice 2 because this slice alone cannot configure a space.
