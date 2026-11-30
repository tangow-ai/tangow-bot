import { getDomainWithoutSuffix } from "tldts";

function slugWords(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function deriveMcpSlug(name: string): string {
  return slugWords(name) || `mcp-${Date.now()}`;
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
 * else the organization and space names as a slug, plus the space id's last 4 characters when an
 * older space already took that suffix. Oldest first, so joining a namesake space never renames the
 * tools an "Always" rule names. Never contains `__`, which ends the server part of a tool name.
 */
export function mcpSpaceSuffixes(spaces: PersonSpace[]): Map<string, string> {
  const suffixes = new Map<string, string>();
  const taken = new Set(["personal"]);
  for (const space of spaces) {
    if (space.personal) {
      suffixes.set(space.id, "personal");
      continue;
    }
    // Capped to keep tool names short.
    const base =
      slugWords(`${space.organizationName} ${space.name}`)
        .replace(/_+/g, "-")
        .slice(0, 32)
        .replace(/-+$/, "") || "space";
    const suffix = taken.has(base) ? `${base}-${space.id.slice(-4).toLowerCase()}` : base;
    taken.add(suffix);
    suffixes.set(space.id, suffix);
  }
  return suffixes;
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
