import type { McpServerConfigInput } from "@tangow/contracts";

/** Shape of the encrypted MCP credential blob. `oauth` holds SDK OAuth state
 * (tokens, client registration, PKCE verifier) managed by McpOAuthBroker. */
export type McpSecretMaterial = {
  secret?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  oauth?: Record<string, unknown>;
};

export type McpMaterialUpdate =
  | { action: "keep" }
  | { action: "store"; material: McpSecretMaterial };

/** Compute the next encrypted credential blob for an MCP server update.
 *
 * - "keep": the update carries no credential data; leave the stored blob as is.
 * - "store": rewrite the blob. An empty material means credentials were
 *   cleared entirely — the caller should delete the secret row and null the
 *   server's secretId instead of storing an empty object.
 *
 * Supplied maps replace the complete set. Never carry omitted maps to a
 * different server or process. OAuth state is bound to the endpoint. */
export function buildMcpUpdateMaterial(
  existing: McpSecretMaterial,
  config: McpServerConfigInput,
  options: { clearOAuth?: boolean; resetMaps?: boolean } = {},
): McpMaterialUpdate {
  const material = { ...existing };
  if (options.clearOAuth) delete material.oauth;
  if (options.clearOAuth || options.resetMaps) {
    delete material.headers;
    delete material.env;
  }
  const clearing = config.clearCredential === true;
  if (clearing) {
    return { action: "store", material: material.oauth ? { oauth: material.oauth } : {} };
  }
  const map = config.transport === "stdio" ? config.env : config.headers;
  const removed = Object.keys(existing).length !== Object.keys(material).length;
  if (config.secret) material.secret = config.secret;
  if (map && (Object.keys(map).length || Object.keys(material).length)) {
    material[config.transport === "stdio" ? "env" : "headers"] = map;
    return { action: "store", material };
  }
  return removed || config.secret ? { action: "store", material } : { action: "keep" };
}
