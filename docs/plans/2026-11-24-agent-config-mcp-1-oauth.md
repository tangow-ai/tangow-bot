# Authorize an MCP client and manage its access

## 1. Scope and vocabulary

Implement [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) with OAuth 2.1, dynamic client registration (DCR), S256 PKCE and opaque tokens. A browser handles sign-in, space selection and consent. Web and Electron share Connected apps. Mobile browsers support both flows without Expo changes. The grant contract lets the resource server check access and record use.

| Term | Meaning |
| --- | --- |
| O, A, R, W | O is the origin of `env.authUrl` (BETTER_AUTH_URL defaults to WEB_ORIGIN). A = O + `/api/auth`, R = O + `/mcp`, W = `env.webOrigin` without trailing slash. Never infer these from Host. |
| Tuple | Registered `OauthClient.clientId` (distinct from its row ID), user ID and space ID, stored as `clientId,userId,referenceId`. |
| Grant | One `OauthConsent` row for a tuple. A live grant is unexpired with `resources=[R]`. It covers a scope set if it contains every member. |
| Eligible | Exact `SpaceMember(spaceId,userId)` with `Space.deletingAt = null`. Ignore the app's active space and space header throughout OAuth and MCP. |
| `ba_pl` | Provider-signed session ID marking completed space selection. |
| Request store | Per-dispatch memory shared by Tangow’s checks, hooks and Prisma extension. It never spans redirects. |
| Pin | The request-local object set in §4.3 for code issuance. Its `grantId` binds the code to that particular grant even if the tuple is later reapproved. |
| H(value) | SHA-256 of UTF-8 bytes, encoded as unpadded base64url, the provider's token digest. |

## 2. Routing and registration

Mount in Hono (`apps/api/src/app.ts`). Proxy only OAuth discovery paths (`/.well-known/oauth-*`, `/.well-known/openid-configuration*`) to the API before SPA fallback in `infra/compose/Caddyfile.{prod,cloudflare.example}` and `apps/web/vite.config.ts` (dev and preview). Preserve headers, bodies, unrelated well-known files and the outbound `/mcp/oauth/callback` web route.

### 2.1 Provider and discovery

In `packages/auth/src/index.ts`, add [@better-auth/oauth-provider 1.7.20](https://www.npmjs.com/package/@better-auth/oauth-provider/v/1.7.20) alongside `bearer()` and `organization()`. In `createAuth` wire the picker and space reference hooks (§4.3), the verification hook and Prisma query extension for code issuance (§4.9), and the token issuance checks (§4.12).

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

Set Better Auth's `onAPIError.errorURL` to W + `/oauth/error` for OAuth errors. No device flow, client discovery or token prefixes.

Use the plugin’s default rate limits. In production Better Auth counts requests per path and client IP in process memory, sharing a path bucket if IP is unavailable. Per minute allow 5 register, 30 authorize, 20 token and 30 revoke. Preserve 429 and Retry-After.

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

In Hono apply existing credentialed CORS and body limits (`apps/api/src/request-body-limit.ts`), then mount Tangow’s `A/mcp/authorization` and `A/mcp/authorization/space` before the Better Auth catch-all. Keep ordinary auth and RPC behavior. Never log queries, codes, credentials, tokens or bodies.

- These OAuth routes, including discovery, accept absent Origin except cookie mutations, which require it. Reject any supplied untrusted Origin with 403 using `isTrustedOrigin` in `apps/api/src/app.ts`. Only trusted origins receive browser CORS access. OPTIONS stays with CORS.
- Strip Authorization before session lookup and dispatch on authorize, `A/sign-in/email` with `oauth_query`, the two `A/mcp/authorization` routes above, Continue and consent only. Strip cookies on register, token and revoke. Preserve client authentication.
- Extend `isBlockedAuthPath` in `packages/auth/src/index.ts` after stripping exactly `/api/auth` and normalizing like Better Auth. Under `/oauth2` allow GET authorize and POST register, continue, consent, token and revoke only. Block organization routes as today, `/admin/oauth2`, `/jwks`, `/.well-known/*` under A and encoded, duplicate-slash or trailing-slash aliases. Return existing 404 JSON `{error:"Not available in version 1"}`.
- OAuth errors use JSON `{error,error_description?}` unless a redirect is specified. Throw typed Better Auth `APIError` before generic handling. Database outages return generic 503 without credentials or fallback.

### 2.3 POST A/oauth2/register

**Input.** Unauthenticated JSON with nonempty `redirect_uris`. Omitting `client_name` leaves the stored name null. A supplied name must be a nonblank string. Other optional descriptive fields are `client_uri,logo_uri,contacts,tos_uri,policy_uri,software_id,software_version,software_statement`.

**Checks.** Use provider URI validation. All callbacks must be absolute, without credentials or fragments. Honor explicit `application_type` of web or native. Otherwise infer native for any private scheme or exact HTTP loopback, web for the rest.

- Both accept non-loopback HTTPS. Web rejects HTTP even on localhost. Native also accepts HTTP on exactly localhost, 127.0.0.1 or [::1], and private schemes per `isNativePrivateUseRedirectUri`.
- Private means a reverse-domain scheme followed by a single slash without authority, or a scheme with host and slash-prefixed path (reject `myapp://cb` without a path). Reverse-domain requires at least two dot-separated ASCII alphanumeric labels, allowing interior hyphens and starting with a letter. Exclude http, https, ws, wss, file, ftp, mailto, javascript, data, vbscript, blob, about and view-source.
- Accept `token_endpoint_auth_method` from `methods` (default `client_secret_basic`). Default `grant_types` to both configured grants for older clients. Explicit lists must include authorization code and no unsupported grants. Only `response_types:["code"]` is supported and defaulted. Optional space-separated `scope` may contain only configured scopes.
- Reject `jwks,jwks_uri,backchannel_logout_uri,backchannel_logout_session_required,post_logout_redirect_uris,skip_consent,subject_type,resources`. If supplied require `dpop_bound_access_tokens:false` and `require_pkce:true`. Forward only supported metadata. Ignore other fields including server-assigned IDs, secrets, timestamps, owner, reference and status to prevent clients controlling server state.

**Write.** Insert a fresh `OauthClient` with generated ID, unique `clientId`, timestamps, encrypted nonexpiring confidential secret, `redirectUris,grantTypes,responseTypes,applicationType,tokenEndpointAuthMethod` and respective descriptive columns `name,uri,icon,contacts,tos,policy,softwareId,softwareVersion,softwareStatement`. The provider stores both configured scopes as the ceiling even for subset registration. No owner, discovery ID, resource links or consent. Absent `requirePKCE` means required.

**Output.** 201 no-store JSON with `client_id,client_id_issued_at` (Unix seconds), effective `redirect_uris,application_type,grant_types,response_types,token_endpoint_auth_method`, space-joined stored ceiling `scope`, supplied descriptive metadata and `disabled:false,dpop_bound_access_tokens:false`. Only confidential clients receive `client_secret,client_secret_expires_at:0`.

**Code-only registration.** Keep explicit `grant_types:["authorization_code"]` unchanged. The client can receive and redeem refresh tokens because `clientAllowsGrant` in 1.7.20 implicitly permits refresh for code clients. Issuance still depends on §4.10.

**Errors.** 400 `invalid_redirect_uri` for bad or missing callbacks, `invalid_scope` for unsupported scopes, `invalid_client_metadata` for other violations including unsupported grant, response type, application type or authentication method, DPoP or disabled PKCE.

## 3. Database invariants

Generate the configured PostgreSQL schema, update `packages/db/prisma/schema.prisma`, migrate and regenerate Prisma. Preserve provider fields, JSON, lists, indexes and unique token hashes. Provider models are `OauthClient, OauthResource, OauthClientResource, OauthRefreshToken, OauthAccessToken, OauthConsent, OauthClientAssertion`. Tangow adds `McpOAuthSelection` and `McpOAuthCode`. The plugin seeds R. Existing outbound MCP data stays separate.

| Record | Constraints and lifetime |
| --- | --- |
| Grant | Tuple columns NOT NULL and jointly unique. FK `(referenceId,userId)` → `SpaceMember(spaceId,userId)` ON DELETE CASCADE. Better Auth generates `id` on insert. Keep both ID and expiry on in-place reapproval, even near expiry. Without a new refresh, access can therefore end before the token expires. After deletion a new approval gets a new ID. Add nullable `lastUsedAt` and required `expiresAt`. Materialize SQL default `CURRENT_TIMESTAMP + make_interval(secs => N)` with N equal to §2.1’s `refreshTokenExpiresIn`. See §4.12 step 2 for extensions. |
| `McpOAuthSelection` | Primary key `(sessionId,requestKey)`, session delete cascade, required `spaceId,expiresAt`, nullable `decisionAt`. Keep space ID as text without FK so deletion leaves a stale choice to reject rather than silently selecting another space. |
| `McpOAuthCode` | Primary key `id`, required indexed `grantId` referencing the grant. Both token tables’ indexed `authorizationCodeId` reference this binding. Cascade all three links. Verification expiry or consumption does not remove this binding. Keep it until grant deletion because token descendants still need it. No FK to Verification and no scheduled cleanup. |
| Tokens | Client FKs target `clientId`. Both have nullable JSON `confirmation` for sender key binding and nullable session FKs with SET NULL. |

**Session lifetime**

- Cookie or session expiry alone leaves access tokens and grants intact. Only code exchange checks for a live issuing session.
- On session deletion through Better Auth, including logout, the provider’s `databaseHooks.session.delete.before` snapshots linked token IDs. After SET NULL its `after` hook revokes the access tokens and only refresh tokens lacking offline access by ID. Grants and offline refresh survive.
- Test these native hooks. Revocation is best effort with failures logged. No extra trigger.

## 4. Authorization by request

Put Tangow hooks in `packages/auth/src/mcp-oauth.ts`. Import `getOAuthProviderState` and `verifyOAuthQueryParams` from the provider. The signing secret is the existing `env.authSecret` passed to `createAuth` as `secret`.

- Start a fresh `AsyncLocalStorage.run` before request checks and keep the same store through `auth.handler`. Store the verified expiry, choice claim, pin or submitted credential digest only when that step needs them.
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
- **Checks.** Inspect decoded occurrences with `URLSearchParams.getAll`. Default absent `scope` to both configured scopes in ASCII order and absent `resource` to R. Silently drop unlisted inputs (including `login_hint,nonce,max_age`) except explicitly forbidden keys below. Forward listed inputs with defaults applied.
  - For a supplied `resource` require exactly one value equal to R.
  - For a supplied `scope` require exactly one value. Split on ASCII spaces, discard empty pieces, deduplicate and sort ASCII ascending. Reject unconfigured scopes. Apply §4’s scope table and forward space-joined.
  - Reject duplicate listed inputs, empty state, any supplied `prompt` except exactly `consent` or `none` (no combinations), `dpop_jkt` and reserved `sig,exp,ba_iat,ba_param,ba_pl`.
  - Leave `response_type=code` validation to the provider. It verifies enabled client, registered callback, scope, resource and S256 PKCE before post-login. Native HTTP loopback matching allows a different port.
- **Writes.** With a session run §4.3. Otherwise none.
- **Output.** Browser navigation returns 302 to login without a session or to §4.3’s destination. Client callbacks carry code or error, supplied state and `iss=A`.
- **Errors.** The provider verifies the callback even for response type errors. Never send an error to an unverified callback.

| Condition | Response |
| --- | --- |
| Mount rejects resource, scope or other input | 400 JSON even on navigation, before provider dispatch, `invalid_target`, `invalid_scope` or `invalid_request` respectively |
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

- **Input.** Extend the existing `/sign-in` route in `apps/web/src/App.tsx` and `AuthPage` in `apps/web/src/pages/Auth.tsx`. Add Q to ordinary email sign-in only on OAuth login, posting `{email,password,oauth_query:Q}`.
- **Checks.** Apply §4.1’s sign-in phase rule. Keep ordinary email verification policy. No other login method is configured.
- **Writes.** Better Auth sets the session cookie. Its after hook resumes authorize under that session.
- **Output.** Follow the provider’s JSON redirect from §4.3 before ordinary `App.tsx` navigation.
- **Errors.** Keep sign-in errors. Run sign-up, reset and verification separately to keep Q out of email. Return to the original tab or restart if lost or expired.

### 4.3 Provider transition after authentication or Continue

**Input.** `postLogin.shouldRedirect({headers,user,session,scopes,isContinuation})` runs after callback verification. **Initial authorization** is this hook’s first pass on direct authorize with a session or on resumption after sign-in (`isContinuation=false`). Only Continue sets `isContinuation=true`. Always check the saved choice independently.

**Checks.** Build one key from these sources. Never reconstruct a resumed authorization from the POST URL.

| Caller | Authorization fields |
| --- | --- |
| `shouldRedirect` and `consentReferenceId` | Parse `(await getOAuthProviderState())?.query` as URLSearchParams. Better Auth sets it even on a direct GET without Q. |
| Browser helpers and pre-dispatch checks | Parse verified Q as URLSearchParams. |
| Verification hook | Read the object `JSON.parse(data.value).query` directly. |

For every source use its decoded `client_id,redirect_uri,code_challenge,state,scope,resource`. Use the actual callback port. Normalize `scope` as in §4.1 into the array `sortedScopes`, check the sole resource equals R, and compare hook `scopes` when present as a set. Read `prompt` from the same source only for routing. The provider may remove it, so exclude it and all signing fields from the key.

`requestKey = H(JSON.stringify([client_id, redirect_uri, code_challenge, state ?? null, sortedScopes, R]))`

A **valid choice** matches the session ID and request key, has `expiresAt > now` and `decisionAt IS NULL` and names an eligible space. The claim is the row saved by the successful decision update in §4.8. Only that Allow POST may finish against its claim.

**Writes.** On a direct authorize GET with a session, delete expired selections for that session first. Otherwise retain rows until the next such cleanup or session deletion. A signed continuation never replaces a stale choice. Resolve insertion conflicts by rereading the row and applying the same checks.

| State at `shouldRedirect` | Action |
| --- | --- |
| Existing invalid row, including a decided unexpired row even on a new GET | Reject. Never overwrite it. Restart with a fresh PKCE challenge to change the key. |
| Valid choice | Return false. |
| Continue without a choice | Reject. |
| Initial authorization without a row, exactly one eligible space | Insert it and return false even with `prompt=none`. Automatic selection needs no interaction. |
| Remaining initial requests | Return true. The provider signs a picker URL with Q or applies the silent error in §4.1. No choice is written yet. |

On insert fix `expiresAt` to verified Q’s `exp` or now plus `selectionLifetime` for automatic selection on a direct GET. Retrying or re-signing never extends it. Manual selection always uses the picker’s Q and persists across requests by session and key.

**Output.** Returning false proceeds inline. After selection, `prompt=consent` goes directly to signed consent without calling the reference hook yet. Otherwise the provider calls `postLogin.consentReferenceId({user,session,scopes})` before looking up consent.

Each reference call requires a valid choice or the same request’s Allow claim. Return the selected space ID. Before grant lookup delete expired consent for the tuple by ID only where `expiresAt <= now`. This lazy cleanup is sufficient because all uses check expiry. Clear any prior pin. If a live grant covers the requested scopes, set the pin in the request store to the following object.

```ts
{grantId, clientId, userId, referenceId: spaceId, sessionId,
 requestKey, scopes: sortedScopes, resources: [R]}
```

For the lookup following `shouldRedirect`, reuse covering consent by issuing a code (§4.9) without setting `decisionAt`. If coverage is missing, require approval.

**Errors.** Reject a missing provider query, invalid existing choices or missing required choices with 409 `invalid_request`. For top-level navigation use the local error page. For `prompt=none` use §4.1’s callback errors only when interaction would be needed.

### 4.4 GET A/mcp/authorization (picker)

- **Input.** Query `step=space&oauth_query=<encoded Q>`.
- **Checks.** Apply §4.1’s picker phase rule. If a selection exists, require a valid choice.
- **Writes.** None.
- **Output.** 200 `{clientName,spaces:[{id,name}],selectedSpaceId:string|null}`. Return the raw registered name or null for both picker and consent. The picker receives `clientName` but does not display it. List all eligible spaces by name then ID (both ascending, PostgreSQL C collation). Initially select none, or the saved ID on reload. Render the empty list per §7.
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
- **Writes.** Atomically set `decisionAt` to now on the valid choice where `decisionAt IS NULL`. Require one update. Save the returned `sessionId,requestKey,spaceId,decisionAt` as this request’s claim, then dispatch to the provider.
  - **Deny.** The provider returns before grant lookup. Existing grants stay unchanged even for different requested scopes.
  - **Allow.** Both reference calls repeat the session, key, expiry and eligibility checks. Replace the null check with an exact match on all four claim fields, including the non-null timestamp.
  - The first call supplies the space for tuple lookup. The provider inserts consent or updates it in place, replacing scopes and resources even when narrower. Broader credentials then fail coverage. On `oauthConsent.create` the extension passes the insert through unchanged and returns its result, mapping only the tuple conflict below. Updates bypass the extension.
  - The provider removes the consent prompt and resumes authorize with `postLogin:true` because the signed session marker matches. It skips `shouldRedirect` entirely, so there is no `isContinuation` value or picker. The second reference call sets the §4.3 pin from the persisted grant even on first approval.
  - Claim, grant write and code transaction commit separately. Later failures never reopen a decision.
- **Output.** The provider returns a JSON redirect to the callback with state if supplied, `iss` and either `access_denied` or the code. Closing without submitting makes no decision.
- **Errors.** Failed claim, stale choice or competing tuple insert (Prisma P2002 at `oauthConsent.create`) → 409 `invalid_request`.

### 4.9 Issue the code internally

- **Input.** The provider generates a code with lifetime `codeExpiresIn` and calls `databaseHooks.verification.create.before(data,ctx)` with `data.identifier=H(code)`. Only handle parsed `data.value` tagged `type:"authorization_code"`. Leave other verifications alone.
- **Checks.** Require the final §4.3 pin. Compare `value.query.client_id`, `value.userId`, `value.referenceId`, `value.sessionId`, normalized `value.query.scope` and `value.resource` against the corresponding pin fields. Recompute the key from `value.query` and require equality with `pin.requestKey`. Neither key nor grant ID is a provider field. On success record the checked identifier alongside the pin in request-local storage and return `undefined`. Throw on failure because returning false only skips insertion. The hook never writes to the database.
- **Writes.** Better Auth now calls its adapter once. The Prisma query extension on `verification.create` reads the tag from `args.data.value` and requires the stored identifier to match `args.data.identifier` for codes. In a transaction on the original client recheck live coverage by `pin.grantId` and the pin’s tuple, insert `McpOAuthCode(id=data.identifier,grantId=pin.grantId)`, then return `tx.verification.create(args)`. Do not also call `query(args)`. Roll back both on failure.
- **Output.** Only after commit return the callback code. The provider consumes by this digest and copies it into both token tables’ `authorizationCodeId` through all rotations.
- **Errors.** Missing or mismatched approval or P2003 on `McpOAuthCode.grantId` → 409 `invalid_request` without code, local error page on navigation.

### 4.10 POST A/oauth2/token (code)

**Form rules for token and revoke**

- Use `application/x-www-form-urlencoded`. Send `client_id` for public clients, HTTP Basic with client ID and secret for `client_secret_basic`, or `client_id,client_secret` in the form for `client_secret_post`.
- Inspect before flattening. Reject duplicate parameters, mixed methods, malformed fields and DPoP headers with 400 `invalid_request`. Duplicate token-endpoint `resource` and refresh `scope` instead give 400 `invalid_target` and `invalid_scope` respectively. Drop unlisted keys after validation.
- Missing credentials → 400 `invalid_request` at token, 401 `invalid_client` at revoke. Failed supplied authentication → `invalid_client`, 401 with `WWW-Authenticate: Basic` for Basic, otherwise 400.

**Both token grants**

- Accept optional `resource` per §4.1 (400 `invalid_target`), otherwise inherit the original resource. Unsupported `grant_type` → 400 `unsupported_grant_type`.
- Before dispatch save H(code) or H(refresh_token) in the request store for the issuance hook. Delay lookup until client authentication.
- For the two missing-user cases below inspect only 400 JSON returned by `auth.handler`. Match `error` and any specified `error_description` exactly for that grant type. Return `{error:"invalid_grant"}` on match.

**Code exchange**

- **Input.** Form `grant_type=authorization_code`, `code,redirect_uri,code_verifier`.
- **Checks.** Tangow rejects any `scope` here because the provider would ignore it. The provider authenticates the client before consuming the code.
- **Writes.** Consume Verification once by H(code), then check client binding, callback, resource, scopes, PKCE, user and issuing session. Even a wrong verifier spends the code. Replay can invalidate tokens issued for that code.
- **Output.** Issue under §4.12 with the verified code’s scopes. Issue refresh exactly when they include `offline_access`.
- **Errors.** Supplied scope or missing/expired session → 400 `invalid_request`. Invalid, expired or spent code, mismatched callback, verifier or user → 400 `invalid_grant`. Normalize provider `invalid_user` to `invalid_grant`.

### 4.11 POST A/oauth2/token (refresh)

- **Input.** Form `grant_type=refresh_token`, `refresh_token` and optional `scope`.
- **Checks.** Apply §4.10 form rules. Absent scope inherits the refresh row’s scopes. Normalize supplied `scope` as in §4.1 and apply §4’s scope table. Require a subset of that row. The provider authenticates the client, finds `OauthRefreshToken.token=H(refresh_token)`, checks ownership, expiry, resource and subset, handles replay, then loads the user.
- **Writes.** Authenticated replay of a revoked refresh invalidates all refresh families and linked access tokens for this client and user across spaces. Grants survive. This provider response to replay is separate from revoking one space.
- **Output.** Issue under §4.12 with the requested or inherited scopes. Rotate if old or effective scopes include `offline_access`. Dropping it therefore produces one replacement with the narrowed scopes. Using that replacement returns access alone. The replacement remains reusable until expiry or revocation and cannot regain offline access.
- **Errors.** Unsupported scopes or scope expansion → 400 `invalid_scope`. Unknown, foreign, expired or replayed refresh → 400 `invalid_grant`. Normalize `invalid_request` with `error_description:"user not found"` to the same error.

### 4.12 Issue tokens internally

- **Input.** The provider calls `customTokenResponseFields({grantType,user,scopes,metadata,verificationValue})` after validation and before any rotation. It supplies effective scopes but no refresh row or client argument.
  - **Code source.** Use `verificationValue`, the parsed §4.9 object. Read client from `query.client_id`, scopes from normalized `query.scope`, user and space from `userId,referenceId` and resources from singular `resource` (array). Use saved H(code) as the binding ID. No token exists, so skip the token confirmation check.
  - **Refresh source.** Reload the unexpired, unrevoked refresh row where `token` equals the saved digest. On both token tables use `clientId,userId,referenceId,resources,scopes,confirmation` and binding ID `authorizationCodeId`.
- **Identity and coverage checks shared with MCP.** Follow the binding to the live grant by ID. Require exact non-null tuple agreement, enabled client, eligibility, matching user, exactly `[R]` on the source and, for token rows, null `confirmation`. Require grant coverage of both original source and effective scopes. The grant limits rights and never supplies missing scopes.
  - Reject absent users and messaging identities via `isMessagingEmail` in `packages/core/src/signup-policy.ts` (trimmed lowercase address ends in `@messaging.invalid`).
  - On every issuance and every MCP lookup, including existing users, call `resolveSignupPolicy` (`packages/auth/src/index.ts`). A nonempty allowlist requires `emailVerified=true`. Existing users need neither list membership nor open signup. An empty list adds no verification requirement.
- **Issuance scope check.** Apply §4’s scope table after identity and coverage. Save the checked grant ID, tuple and binding ID in the request store and return `{}`. The hook writes no tokens.
- **Writes.** The provider performs the following writes through its adapter after the hook. Each numbered step commits separately in order.
  1. On rotation the provider’s `incrementOne` sets `revoked` and `rotatedAt` on the old ID only where `revoked IS NULL`. The Prisma adapter returns the updated row, or null on P2025 (no match). Null makes the provider throw 400 `invalid_grant`. Other database exceptions propagate as failures, never as null.
  2. Extend the grant only on refresh issuance or rotation, without an absolute cap. Every new refresh, including a narrowed replacement, expires at issuance plus `refreshTokenExpiresIn`.
     Intercept the provider’s `oauthRefreshToken.create` with §4.9’s Prisma query extension. In one transaction on the unextended client run `tx.oauthRefreshToken.create(args)` and verify the returned `authorizationCodeId` still links to the stored live grant ID and tuple. Update that grant to `expiresAt=GREATEST(expiresAt,newRefresh.expiresAt)`. Require one match or roll back both. Return the newly created refresh row to the provider.
  3. The provider sets `refreshId` to step 2’s returned row ID or leaves it unset if no refresh was issued. On `oauthAccessToken.create` the extension passes the insert through unchanged and returns its result, mapping only the binding FK failure below.
- **Output.** 200 no-store JSON `{access_token,token_type:"Bearer",expires_in,expires_at,scope,refresh_token?}`. The provider computes `expires_in=exp-iat` from §2.1, `expires_at` is Unix seconds, `scope` space-joins effective scopes. Include `refresh_token` only after step 2.
- **Token endpoint errors.** Check failure, lost rotation, zero matched grants or P2003 on either token’s `authorizationCodeId` → 400 `invalid_grant` after clean rollback of the failing step. Actual database faults including commit or rollback failure take precedence → 503. Withhold both tokens on failure. Earlier commits stand, including refresh and extension if access insertion fails. Losing the response undoes nothing. Restart authorization.

### 4.13 POST A/oauth2/revoke

- **Input.** §4.10 form with `token` and optional `token_type_hint` ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html)).
- **Checks.** Before dispatch look up refresh ownership by `H(stripAccessTokenAuthorizationScheme(token))` using `better-auth/oauth2`. Compare to the decoded Basic or form client ID. For a known foreign refresh replace only form field `token` with literal `!` before calling `auth.handler`. This cannot match any token (exactly 32 ASCII letters) and avoids the provider’s replay action before ownership verification. Always authenticate the client.
- **Writes.** The provider deletes an owned access row, or marks an owned refresh revoked then separately deletes access rows linked by `refreshId`. A matching previously revoked refresh invokes §4.11 replay handling even after voluntary revocation. Once deleted it is unknown. Unknown and foreign tokens change nothing.
- **Output.** 200 empty including unknown and foreign tokens.
- **Errors.** Missing or empty token → 400 `invalid_request`.

## 5. Grant contract

Export two asynchronous functions from `@tangow/auth`, implemented in `packages/auth/src/mcp-grants.ts` with Prisma, policy settings and R bound at startup. The consumer never needs the storage models. Return the protected resource metadata URL as `resourceMetadataUrl` alongside these functions, using O and the path-specific discovery endpoint in §2.1.

`resolveMcpGrant(token: string)` accepts the raw opaque bearer value. Resolve from storage on each call, including calls by existing users. Return one of the following results.

| Result | Condition |
| --- | --- |
| `{status:401}` | No `OauthAccessToken.token=H(token)`, expired, revoked or any §4.12 identity or coverage failure using that row’s own scopes. |
| `{status:403}` | Required scope check fails under §4’s scope table. |
| `{status:503}` | Storage or policy lookup unavailable. |
| `{status:200,grantId,userId,spaceId,email,isDeploymentOwner}` | Admitted. Use the linked grant ID, exact membership and its user, with string IDs and email. The boolean compares `DeploymentSettings["default"].ownerUserId` to the user ID. |

Use `packages/db/prisma/schema.prisma` for model fields. Avoid `requireMembership` in `packages/db/src/scope.ts` because it can fall back to another space. A request admitted before revocation may finish. Later lookups must see the revocation.

`recordMcpUse(grantId: string): Promise<void>` advances `lastUsedAt` monotonically to server time by ID alone. Ignore missing rows and accounting failures so they cannot affect an admitted response.

## 6. Account revocation

Add `oauthGrants` to `appContract` in `packages/contracts/src/rpc.ts` and `authed` in `apps/api/src/router.ts`, app session only.

- `list()` returns `{id,clientName:string|null,spaceId,spaceName,lastUsedAt:string|null}[]` for the actor user’s unexpired grants on eligible spaces across the account. One row per grant ID. Re-registration creates an independent identity even with identical metadata. Sort by last use descending (null last), then raw client name (null as empty), space name and grant ID using §4.4’s ascending text order and collation. Serialize timestamps as ISO strings.
- `revoke({grantId:Id})` deletes by ID and actor user ID, cascading per §3. Return `{ok:true}` even for absent or foreign IDs. No owner override. Preserve sibling grants and their tokens.

## 7. Screens and copy

- `apps/web/index.html`. Put `<meta name="referrer" content="no-referrer">` before assets to protect signed queries from the first request, including sign-in and Electron.
- `apps/web/src/App.tsx`. Route the picker, consent and local error pages outside the signed-in shell. Keep sign-in in `apps/web/src/pages/Auth.tsx` (§4.2).
- `apps/web/src/pages/onboarding-screen.tsx`. Reuse this layout with Quiet tokens from `docs/design-system.md` and existing Button, OptionTile, SettingRow, AlertDialog and Shimmer primitives.
- `apps/web/src/pages/settings-sections.ts`. Add `connected-apps` after Providers in `ACCOUNT_SETTINGS_SECTIONS` and register its label and Lucide Plug icon in `SETTINGS_NAV`. The palette in `apps/web/src/pages/shell/command-palette.tsx` already reads this list via `accountSettingsSections()`.
- `apps/web/src/pages/SettingsOverlay.tsx`. Render the Connected apps panel under Settings → Account.

Format ISO last use via `Intl.DateTimeFormat(appLocale,{dateStyle:"medium",timeStyle:"short"})` in the device zone for recognizable local times. Escape client and space names as plain text. No remote logos. Extract English UI strings with `pnpm --filter @tangow/web intl:extract` and use the existing English fallback pending translations. Protocol text stays English.

Show a skeleton while loading, disable controls while submitting, focus the heading on entry and announce and focus inline errors. Return focus to the row or list after confirmation.

| Context | Exact text and interaction |
| --- | --- |
| Picker | “Choose a space” · selection and client name handling per §4.4 · “Continue” disabled without selection. Append the space ID only for duplicate names. |
| No choices | “You don’t have access to a space.” No action. |
| Consent | “Allow {clientName} to configure {spaceName}?” · “Can read, create, and update bots, groups, routines, and skills.” · “Deny” · “Allow” |
| Missing client name | Render “Unnamed app” for null. Use the same fallback defensively for blank stored names. §2.3 rejects blank names at registration. |
| OAuth terminal failure (takes precedence) | “Start again from your connected app.” Hide actions on the local error page, a redirect response missing a usable absolute URL, picker or consent 400/401/403/409, or **any** failed Continue, Allow or Deny, including network errors, 429 and 5xx. Restart from the client with a new PKCE challenge to avoid repeating decisions. Any committed grant follows normal reuse. |
| OAuth network error, 429 or 5xx on picker GET, consent GET or picker save only | “Couldn’t reach Tangow.” · “Retry” repeats the identical request. Respect Retry-After. |
| Navigation and panel | “Connected apps” · client, space, last use or “Never used” · “Revoke” with accessible name “Revoke access for {clientName} in {spaceName}” |
| Connected apps empty or load failure | “No connected apps.” or “Couldn’t load connected apps.” · “Retry” |
| Connected apps confirmation | “Revoke access for {clientName} in {spaceName}?” · “Cancel” · “Revoke”. Refresh without toast on success. On failure retain row and dialog, show “Couldn’t revoke access.” and allow retry. |

## 8. Acceptance and delivery

Automate offline with fake data.

1. Exercise discovery, aliases, allowed methods, CORS, registration, client authentication, rate limiting and credential isolation over HTTP. Check both Caddy files and both Vite maps against local discovery routes. Leave other well-known routes intact.
2. Run the signed flow against the pinned provider with public loopback and confidential HTTPS clients. Cover sign-in and existing cookies, zero/one/many spaces, silent and explicit prompts, denial preserving consent, callback state and issuer, invalid redirects, PKCE, tampered Q and wrong phases.
3. Exercise different challenges in two tabs, a repeat with a decided key, expiry, concurrent Allow, sign-in or account changes and re-registration. Assert no second picker or duplicate Verification after Allow.
4. On PostgreSQL test migration, constraints, grant and selection expiry, pin failure and rollback, single use, code-only registration, omitted and narrowed scopes, rotation races versus database faults and the surviving writes after each failure.
5. Exercise the grant contract directly. Cover cross-space replay and linked tokens, foreign clients and users, repeated and account revocation, stale credentials after reapproval, session expiry versus deletion, lost membership, rejoining, space/user deletion, unverified existing users after a policy change, non-null confirmation, last use and §6 ordering.
6. In Playwright use a local client to approve, exchange, list and revoke. Check denial, automatic selection, duplicate space names and retry behavior. Capture picker, consent and settings at desktop and 390×844 via `captureScreenshot`.

**CHANGELOG.** Defer the single product entry to slice 2 because this slice alone cannot configure a space.
