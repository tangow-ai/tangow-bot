import { getDomainWithoutSuffix } from "tldts";
import { deriveMcpSlug } from "./mcp.js";

// Not exported from the index: tldts carries the whole public-suffix list, which only the custom apps screen needs.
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
