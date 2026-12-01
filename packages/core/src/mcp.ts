import { getDomainWithoutSuffix } from "tldts";

function slugWords(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/** A server's slug: never `--`, which sets a primary bot's server apart from its space. */
export function deriveMcpSlug(name: string): string {
  return slugWords(name).replace(/-{2,}/g, "-").replace(/-+$/, "") || `mcp-${Date.now()}`;
}

/** A space the person belongs to, as their primary bot names it. */
export type PersonSpace = {
  id: string;
  name: string;
  organizationName: string;
  personal: boolean;
};

/** How an app's space reads next to its name, `Acme · General`; the personal space needs none. */
export function spaceLabel(space: PersonSpace): string | undefined {
  return space.personal ? undefined : `${space.organizationName} · ${space.name}`;
}

/**
 * The space part of the primary bot's MCP tool names, `mcp__<slug>--<suffix>__<tool>`: `personal`,
 * else the organization and space names as a slug ending with the space id's last 4 characters.
 * It depends only on the space, never on the person's other spaces, so an "Always" rule on a tool
 * keeps naming that space's server. It never holds `--`, so the last `--` of a server part starts
 * its suffix whatever the slug before it holds.
 */
export function mcpSpaceSuffix(space: PersonSpace): string {
  if (space.personal) return "personal";
  const name = slugWords(`${space.organizationName} ${space.name}`).slice(0, 32);
  return `${name}-${space.id.slice(-4)}`
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function deriveMcpApp(endpoint: string) {
  const url = new URL(endpoint.trim());
  const host = url.hostname.replace(/^(?:(?:mcp|api|www)\.)+/, "");
  const label = getDomainWithoutSuffix(host) ?? host.split(".")[0] ?? host;
  const name = label.charAt(0).toUpperCase() + label.slice(1);
  return {
    name,
    slug: deriveMcpSlug(name),
    endpoint: url.href,
    transport: url.pathname.endsWith("/sse") ? ("sse" as const) : ("streamable_http" as const),
  };
}
