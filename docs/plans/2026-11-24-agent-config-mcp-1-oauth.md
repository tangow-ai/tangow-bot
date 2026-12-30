# Authorize an MCP client and manage its access

> Superseded. See [Agent access](../agent-access.md) for the current permissions, tools and setup.

## 1. Scope and vocabulary

Authorize an external MCP client to configure one Tangow space using [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), dynamic client registration (DCR), S256 PKCE and opaque tokens. Use the system browser and its cookies, including from Electron. Desktop shares the web settings panel. Mobile browsers need no Expo changes.

- **O** is the public origin. Require `BETTER_AUTH_URL` and `WEB_ORIGIN` to resolve to the same origin for MCP, as in the self-host guide. Use `new URL(env.authUrl).origin`, never request headers. **A** = O + `/api/auth`. **R** = O + `/mcp`. The MCP SDK checks the configured server URL against the advertised resource. Do not advertise a different host, port or path.
- **Grant** means one `OauthConsent` for the tuple `clientId,userId,referenceId` (registered `OauthClient.clientId`, user ID, space ID). It covers a scope set if it contains every member. A **live token** meets §4.6’s checks.
- **Eligible** means an exact `SpaceMember(spaceId,userId)` with `Space.deletingAt=null`. Ignore the active space and space header throughout OAuth and MCP.
- **Q** is the provider-signed authorization query without `?`. **H** is SHA-256 of UTF-8 bytes encoded as unpadded base64url, the provider’s storage digest.

## 2. Routing and registration

In `infra/compose/Caddyfile.{prod,cloudflare.example}` and both Vite proxy maps in `apps/web/vite.config.ts`, route `/.well-known/oauth-*` to the API before SPA fallback. Preserve other well-known paths and the web callback `/mcp/oauth/callback`. Slice 2 mounts R.

### 2.1 Provider and discovery

In `packages/auth/src/index.ts` add [@better-auth/oauth-provider 1.7.20](https://www.npmjs.com/package/@better-auth/oauth-provider/v/1.7.20) alongside `bearer()` and `organization()`. Pin Better Auth, core and Prisma adapter to 1.7.20. Keep `createAuth(prisma:PrismaClient,env:AuthEnv)`, pass `env.authSecret` as `secret` from the API and set `onAPIError.errorURL` to O + `"/oauth/error"`. Wire §4’s hooks.

```ts
// Seconds. The provider also uses codeExpiresIn for signed queries.
const codeExpiresIn = 600
const refreshTokenExpiresIn = 2_592_000
const methods = ["none", "client_secret_basic", "client_secret_post"]
const scopes = ["offline_access", "tangow:configure"]
const grantTypes = ["authorization_code", "refresh_token"]
oauthProvider({
  scopes, grantTypes, codeExpiresIn, resources: [R], enforcePerClientResources: false,
  accessTokenExpiresIn: 3_600, refreshTokenExpiresIn, refreshTokenReuseInterval: 5,
  disableJwtPlugin: true, storeTokens: "hashed", storeClientSecret: "encrypted",
  allowDynamicClientRegistration: true, allowUnauthenticatedClientRegistration: true,
  clientRegistrationRequirePKCE: true, clientRegistrationDefaultApplicationType: "infer",
  loginPage: O + "/sign-in", consentPage: O + "/oauth/consent",
  postLogin: { page: O + "/oauth/space", shouldRedirect, consentReferenceId },
  customTokenResponseFields
})
```

**Client authentication.** Require S256 for all clients. Use form `client_id` alone for explicit `none`, HTTP Basic for `client_secret_basic` (default) or form ID and secret for `client_secret_post`. Advertise exactly `methods` on both endpoints. The provider accepts public revocation but omits `none` there, and its built-in `private_key_jwt` has no disable switch.

**Discovery.** Serve these GETs in `apps/api/src/app.ts`.

- `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource` return `{resource:R, authorization_servers:[A], bearer_methods_supported:["header"], scopes_supported:scopes}`.
- For `/.well-known/oauth-authorization-server/api/auth` project `oauthProviderAuthServerMetadata(auth)` to:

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

### 2.2 HTTP boundary

After existing credentialed CORS and body limits, mount §4’s helpers before the Better Auth catch-all. Extend `isBlockedAuthPath` to expose only the OAuth endpoints below, excluding provider management, introspection and JWKS. Implement this factory in `packages/auth/src/mcp-oauth.ts` and re-export it via `index.ts`.

```ts
export declare function createMcpOAuthHandler(auth:ReturnType<typeof createAuth>, prisma:PrismaClient, secret:string):
  (request:Request) => Promise<Response>
```

Bind once in `app.ts` with the same secret. Route helpers and the allowed auth catch-all through it. Forward ordinary auth to `auth.handler` unchanged. Keep provider defaults for validation, redirects, rate limits and errors unless specified.

- Require trusted Origin via `isTrustedOrigin` on browser POSTs (sign-in with Q, space save, Continue, consent). On OAuth routes return 403 for missing required, empty or untrusted supplied Origin. It is optional elsewhere. Leave OPTIONS to CORS.
- Reject body field `oauth_query` on any other POST under A with 400 `invalid_request` before filtering. Use cookies alone for browser sessions, remove cookies and Authorization on register, and preserve only client authentication on token and revoke.
- Use `Cache-Control: no-store` on helpers and OAuth redirects. Never log queries, credentials or bodies. For Tangow errors use JSON `{error}`. Storage failure gives 503 `temporarily_unavailable`, other unexpected failures 500 `server_error`.

### 2.3 POST A/oauth2/register

Accept unauthenticated JSON. Reject a supplied `token_endpoint_auth_method` outside `methods` with 400 `invalid_client_metadata`. Delegate metadata, application type inference, callback validation, client creation and the 201 response to the provider. Public clients receive no secret. Omitted grants default to authorization code, which permits refresh in this version. Each registration gets a new client ID, even with identical metadata.

## 3. Persistence

Generate the Prisma schema in a scratch project using §2.1’s configured `auth.ts` and `npx auth@1.7.20 generate --config ./auth.ts --adapter prisma --dialect postgresql --output ./generated.prisma --yes`. Merge the seven `Oauth*` models and inverse relations into `packages/db/prisma/schema.prisma`. Keep core models and generated fields, indexes and relations. The provider seeds `OauthResource.identifier=R`.

- On `OauthConsent` require `userId,referenceId`, add a unique tuple in §1 order, nullable `lastUsedAt DateTime?` and a cascading FK `(referenceId,userId)` to the existing unique `SpaceMember(spaceId,userId)`. Membership removal deletes approval.
- Add `McpOAuthSelection` with composite PK `(sessionId,requestKey)`, cascading FK `sessionId` to `Session.id`, required `spaceId` (all strings) and `expiresAt DateTime`. Recheck eligibility on use.

Generate the migration with `pnpm --filter @tangow/db migrate:dev --name mcp_oauth --create-only` and run `pnpm db:generate`. Use synchronized clocks. Leave session deletion and token lifetimes to Better Auth. Session expiry prevents code exchange but does not by itself revoke issued tokens.

## 4. Authorization flow

Use `AsyncLocalStorage` in `mcp-oauth.ts` to pass only the current request’s displayed space or token source to hooks. Never share that state between requests.

### 4.1 GET A/oauth2/authorize

Forward `client_id,redirect_uri,response_type,code_challenge,code_challenge_method,state,resource,scope,prompt`. Default omitted resource to R and scope to §2.1’s list, forwarding both defaults. Require exactly R (400 `invalid_target`) and configured scopes including `tangow:configure` (400 `invalid_scope`). Use space-separated scope sets.

Use interactive approval. Default missing `prompt` to `consent` so an old registration without visible tokens cannot silently reconnect. Accept `prompt=consent`, which SDK 1.30.0 sends with `offline_access`. Reject other prompts with 400 `invalid_request`. The provider validates client, callback and PKCE, signs the login or picker redirect as needed and prompts for consent after space selection.

**Browser transport.** The provider puts Q directly in the page URL, including `exp`, `ba_iat`, signed field names `ba_param` and `sig`. Consent also carries `ba_pl=<session.id>`. Send `location.search.slice(1)` unchanged as `oauth_query` in a JSON POST or URL-encoded helper GET. For browser POSTs use `Accept: application/json`. Follow `{redirect:true,url}` per §7. Ordinary navigation uses 302.

Verify Q using `await verifyOAuthQueryParams(Q,secret)` from the provider (400 `invalid_signature` on failure). After login require a cookie session (401 `unauthorized`) and enabled client. Require the current session’s marker for consent and no marker for earlier steps. Disabled client, wrong phase or stale selection → 409 `invalid_request`. Require the specified operation fields and forward only provider fields. Malformed JSON or wrong operation shape → 400 `invalid_request`.

### 4.2 POST A/sign-in/email

On `/sign-in` with `sig` show `AuthPage` even with an existing session. Ignore `next`. Send `{email,password,oauth_query:Q}`. Keep ordinary verification and login errors. Better Auth sets the cookie and resumes authorization in the same response. Keep the route mounted through session refetch. Open signup and password reset separately without Q. Without `sig` retain normal navigation.

### 4.3 Pick a space

In `postLogin.shouldRedirect({user,session,scopes,isContinuation})` read `(await getOAuthProviderState()).query` from the provider. Helpers use verified Q. From either source compute:

```ts
requestKey = H(JSON.stringify([client_id, redirect_uri, code_challenge, state ?? null,
  sortedScopes, R]))
```

Use decoded values, actual callback port and sorted distinct scopes. Ignore signing fields and prompt. Key choices by session ID and request key. A usable choice is unexpired and eligible. On save upsert the space with expiry now plus `codeExpiresIn` seconds. Ignore expired rows and clean them on subsequent authorization for that session.

1. Initially, if exactly one space qualifies, upsert it and return false. Otherwise return true for the signed picker. On Continue require a usable choice and return false.
2. `GET A/mcp/authorization?step=space&oauth_query=…` returns `{spaces:[{id,name}],selectedSpaceId:string|null}` for eligible spaces ordered by name then ID (ascending PostgreSQL C collation). Preselect a usable choice only.
3. Continue first sends `POST A/mcp/authorization/space` with `{spaceId,oauth_query:Q}`. Check eligibility, save and return `{ok:true}`. Then send `POST A/oauth2/continue` with `{postLogin:true,oauth_query:Q}`. The provider resumes the hook and redirects to consent.

### 4.4 Consent and code

- `GET A/mcp/authorization?step=consent&oauth_query=…` requires a usable choice. Return `{clientName:string|null,space:{id,name}}` from the registered client and selected space.
- `POST A/oauth2/consent` takes `{accept:boolean,spaceId,oauth_query:Q}`. Check the displayed ID against the usable choice, save the ID for this request and forward only `accept,oauth_query`. Deny returns `access_denied` to the callback without changing grants.
- On Allow, `postLogin.consentReferenceId({user,session,scopes})` uses §4.3’s key to check the saved choice against the displayed ID on each call and returns that ID. This prevents a second tab changing the space approved on screen. The provider inserts or updates consent by tuple, removes the consent prompt and resumes authorization. Later saves and approvals win.
- The provider issues a single-use PKCE-bound code via `Verification` and returns the registered callback with code, issuer and supplied state. Leave writes and replay handling to the provider.

### 4.5 POST A/oauth2/token and A/oauth2/revoke

Use form encoding and §2.1 client authentication. For token requests require any supplied `resource` to equal R. Omission inherits the source resource. Let Better Auth authenticate, consume codes, verify callback, PKCE and issuing session, rotate tokens, and return native OAuth responses.

| Grant | Input and Tangow work before dispatch |
| --- | --- |
| `authorization_code` | `code,redirect_uri,code_verifier`. Save the latest `Verification.createdAt` for `identifier=H(code)` before the provider consumes it. The issuance hook receives only the parsed value. |
| `refresh_token` | `refresh_token` and optional narrower `scope`. Save `H(refresh_token)`. The provider checks client ownership and scope subset. |

The provider issues refresh with `offline_access` and rotates on refresh. During §2.1’s reuse interval it can return the same response from its encrypted cache for a retry with matching scopes, resources and sender binding. A concurrent request before caching may get `invalid_grant` without invalidating the family. Outside the interval replay can invalidate that client’s refresh families across spaces for this user. Do not implement another retry path.

Forward revoke with `token` and optional `token_type_hint` directly to Better Auth. Use provider semantics, including its replay handling for previously revoked refresh tokens. Account revocation follows §6.

### 4.6 Admission at issuance and resource access

Implement shared checks in `packages/auth/src/mcp-grants.ts`. At issuance use `customTokenResponseFields({grantType,user,scopes,verificationValue})` before provider writes. For code use `verificationValue.query.client_id`, its original `query.scope`, `userId,referenceId,resource` and §4.5’s saved timestamp. For refresh reload the row by the saved digest. For §5 use the access row. Tokens carry `clientId,userId,referenceId,resources,scopes,createdAt`. Require unexpired, unrevoked tokens and null `confirmation`.

1. Require an enabled client, eligible membership, matching user and exactly `[R]` on source and grant. Look up consent by the source tuple. Require `grant.createdAt <= source.createdAt` and grant coverage of both original and effective scopes. Better Auth 1.7.20 writes consent before code and tokens, all with whole-second timestamps. In-place updates retain creation time. After deletion, reapproval creates a new row, excluding older credentials. Equality must pass for immediate exchange, so timestamps cannot distinguish approvals within one second.
2. Reject missing users and `isMessagingEmail` identities. Move `resolveSignupPolicy` unchanged from `packages/auth/src/index.ts` into sibling `signup-policy.ts` and re-export it. Use initialized deployment policy or the environment fallback. For existing members a nonempty allowlist requires verified email, even at MCP lookup. Verified users need neither list membership nor open registration.
3. Require `tangow:configure` in effective scopes, using the token’s own scopes for §5. Never infer permissions from the grant.

Fail closed on absent source data. At issuance throw 400 `invalid_grant` on admission failure, otherwise return `{}`. Provider replay of a cached response skips issuance. Every MCP request still checks current access.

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

In `apps/api/src/app.ts` extract `mcpGrants?: McpGrants` from `createApp` overrides before merging environment settings. Bind `const grants = mcpGrants ?? createMcpGrants(prisma, env)` once. Set `resourceMetadataUrl` to O + `"/.well-known/oauth-protected-resource/mcp"`.

For every `resolveMcpGrant(token)` look up `OauthAccessToken.token=H(token)` from the raw bearer. Never use `requireMembership`, which can fall back to another space. Apply §4.6 in order and return:

| Result | Condition |
| --- | --- |
| 401 | Missing access row or failed source, identity or coverage checks |
| 403 | Only the final scope check fails |
| 503 | Storage or policy unavailable. The consumer treats unexpected throws the same way. |
| 200 | Return grant ID, exact user and space, email and whether `DeploymentSettings["default"].ownerUserId` matches that user. |

`recordMcpUse(grantId)` advances `lastUsedAt` monotonically to server time by ID alone. Ignore missing rows and accounting failures.

## 6. Account revocation

Add `oauthGrants` to `appContract` in `packages/contracts/src/rpc.ts` and `authed` in `apps/api/src/router.ts`. Use the existing app session actor across spaces. An OAuth access token alone cannot authenticate RPC.

- `oauthGrants.list()` returns `{id:string,clientName:string|null,spaceId:string,spaceName:string,lastUsedAt:string|null}[]` for this user’s grants with at least one live access or refresh token for the tuple. Show one row per grant, most recently used first (null last), then client name, space name and ID. Use ISO dates. Reconnection can create a new DCR client. Hide inactive registrations without merging independent live clients by untrusted name.
- `oauthGrants.revoke({grantId:Id})` deletes consent by ID and actor user ID, returning `{ok:true}` even if absent or foreign. This immediately blocks subsequent admission for the tuple without invoking provider replay handling or affecting other spaces. An admitted request may finish. Revocation is checked by comparing creation timestamps stored at one-second precision, so a credential issued in the same second as a re-approval of a revoked grant is accepted; this is an accepted trade-off for v1.

## 7. Screens and copy

- `apps/web/index.html`. Put `<meta name="referrer" content="no-referrer">` before assets to protect signed queries from the first browser request.
- `apps/web/src/App.tsx`. Route picker, consent and local error outside the signed-in shell. The error page ignores its query. Keep sign-in in `apps/web/src/pages/Auth.tsx` (§4.2).
- `apps/web/src/pages/onboarding-screen.tsx`. Reuse this layout with Quiet tokens from `docs/design-system.md` and Button, OptionTile, SettingRow, AlertDialog and Shimmer from `packages/ui-web/src`.
- `apps/web/src/pages/settings-sections.ts`. Add `external-agents` after Providers in `ACCOUNT_SETTINGS_SECTIONS` and register its label and Lucide Plug icon in `SETTINGS_NAV`. The palette in `apps/web/src/pages/shell/command-palette.tsx` already reads this list via `accountSettingsSections()`.
- `apps/web/src/pages/SettingsOverlay.tsx`. Render the External agents panel under Settings → Account.

Format ISO last use via `Intl.DateTimeFormat(i18n.locale || "en",{dateStyle:"medium",timeStyle:"short"})` in the device zone using `i18n` from `@lingui/core`. Escape client and space names as plain text. No remote logos. Extract English UI strings with `pnpm --filter @tangow/web intl:extract` and use the existing English fallback pending translations. Protocol text stays English.

Show a skeleton while loading, disable controls while submitting, focus the heading on entry and announce and focus inline errors. After cancel focus the invoking button, after success the refreshed list or empty state. Use picker and consent headings as document titles.

Follow a successful §4.1 JSON redirect unchanged only to O’s `/sign-in`, `/oauth/space`, `/oauth/consent`, `/oauth/error` or the callback in the server-verified Q. Match callback scheme, authority including port, path and original query pairs. Reject credentials and relative URLs. Never navigate from Q alone.

| Context | Exact text and interaction |
| --- | --- |
| Picker | “Choose a space” · selection per §4.3 · “Continue” disabled without selection. For duplicate names only, render “{spaceName} ({spaceId})” with the full ID. |
| No choices | “You don’t have access to a space.” No action. |
| Consent | “Allow {clientName} to configure {spaceName}?” · “Can read, create, and update bots, groups, routines, and skills.” · “Deny” · “Allow” |
| Missing client name | Substitute “Unnamed agent” for every null or blank `{clientName}`, including visible names, accessible labels and dialogs. |
| OAuth terminal failure | “Start again from your external agent.” Hide actions on `/oauth/error`, invalid redirects, sign-in Q errors and all other OAuth failures except ordinary login errors and the retry cases below. |
| Network error, 429 or 5xx on picker GET, consent GET or picker save | “Couldn’t reach Tangow.” · “Retry” repeats the request with the current selection. |
| Navigation and panel | “External agents” · one row with client above space, unlabelled date or “Never used” beside them · “Revoke” with accessible name “Revoke access for {clientName} in {spaceName}” |
| External agents empty or load failure | “No external agents.” or “Couldn’t load external agents.” · “Retry” |
| External agents confirmation | “Revoke access for {clientName} in {spaceName}?” · “Cancel” · “Revoke”. Refresh without toast on success. On failure retain row and dialog, show “Couldn’t revoke access.” and allow retry. |

## 8. Acceptance and delivery

Use local clients, fake data and isolated PostgreSQL as in `packages/testkit/src/tangow-setup.postgres.test.ts`. Repeat the browser flow on provider or SDK upgrades.

1. Exercise discovery through the proxies, DCR with public and confidential clients, S256, trusted Origin and resource and scope refusal. Verify the migration and membership cascade.
2. In Playwright use a public SDK client and temporary loopback callback. Request both scopes including `offline_access`. Sign in, choose a space, Allow, exchange, refresh and repeat the same refresh within the reuse interval (§2.1). Check access with §5. Cover Deny, automatic selection, no spaces and a changed selection before consent.
3. Re-register, verify §6 hides stale registrations and revoke from External agents. Confirm old credentials fail after revocation and after reapproval in a later second, while a sibling grant works. Check lost membership and verified versus unverified users under an allowlist.
4. Capture picker, consent and settings at desktop and 390×844 via `captureScreenshot`.

**CHANGELOG.** Defer the single product entry to slice 2.
