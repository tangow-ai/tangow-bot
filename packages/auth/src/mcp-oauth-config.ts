import { createHash } from "node:crypto";

/** Seconds. The provider also uses codeExpiresIn for signed queries. */
export const MCP_CODE_EXPIRES_IN = 600;
export const MCP_ACCESS_TOKEN_EXPIRES_IN = 3_600;
export const MCP_REFRESH_TOKEN_EXPIRES_IN = 2_592_000;
export const MCP_REFRESH_REUSE_INTERVAL = 5;
export const MCP_REFRESH_SCOPE = "offline_access";
export const MCP_CONFIGURE_SCOPE = "tangow:configure";
export const MCP_READ_SCOPE = "tangow:read";
export const MCP_CHAT_SCOPE = "tangow:chat";
/** What a person can let an app do. */
export const MCP_ACCESS_SCOPES = [MCP_CONFIGURE_SCOPE, MCP_READ_SCOPE, MCP_CHAT_SCOPE] as const;
export const MCP_SCOPES = [MCP_REFRESH_SCOPE, ...MCP_ACCESS_SCOPES] as const;
export type McpAccessScope = (typeof MCP_ACCESS_SCOPES)[number];
export const MCP_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
export const MCP_AUTH_METHODS = ["none", "client_secret_basic", "client_secret_post"] as const;

export const scopesOf = (scope: string | null | undefined) => [
  ...new Set((scope ?? "").split(/\s+/).filter(Boolean)),
];

export const accessScopesOf = (scopes: readonly string[]): McpAccessScope[] =>
  MCP_ACCESS_SCOPES.filter((scope) => scopes.includes(scope));

/** Something to allow, and no sending without reading the answer. */
export const isUsableAccess = (scopes: readonly string[]): boolean =>
  accessScopesOf(scopes).length > 0 &&
  (!scopes.includes(MCP_CHAT_SCOPE) || scopes.includes(MCP_READ_SCOPE));

export interface McpOAuthUrls {
  /** The public origin. */
  origin: string;
  /** The authorization server issuer. */
  issuer: string;
  /** The protected resource that tokens must be issued for. */
  resource: string;
  protectedResourceMetadata: string;
}

/** Derive every advertised URL from the configured public origin, never from a request. */
export function mcpOAuthUrls(authUrl: string): McpOAuthUrls {
  const origin = new URL(authUrl).origin;
  return {
    origin,
    issuer: `${origin}/api/auth`,
    resource: `${origin}/mcp`,
    protectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
  };
}

/** SHA-256 of the UTF-8 bytes as unpadded base64url: the provider's storage digest. */
export function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

export function mcpProtectedResourceMetadata(urls: McpOAuthUrls) {
  return {
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: [...MCP_SCOPES],
  };
}

export function mcpAuthorizationServerMetadata(urls: McpOAuthUrls) {
  return {
    issuer: urls.issuer,
    authorization_endpoint: `${urls.issuer}/oauth2/authorize`,
    registration_endpoint: `${urls.issuer}/oauth2/register`,
    token_endpoint: `${urls.issuer}/oauth2/token`,
    revocation_endpoint: `${urls.issuer}/oauth2/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...MCP_SCOPES],
    grant_types_supported: [...MCP_GRANT_TYPES],
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: [...MCP_AUTH_METHODS],
    revocation_endpoint_auth_methods_supported: [...MCP_AUTH_METHODS],
  };
}

/** Ascending byte order of the UTF-8 text, like PostgreSQL's C collation. */
export function compareText(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}
