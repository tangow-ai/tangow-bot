import type { ExternalAgent } from "@tangow/contracts";
import { isPrivateHostLiteral } from "@tangow/contracts/page-head-reader";

export const agentClients = ["Claude Code", "Codex", "Claude", "Other"] as const;
export type AgentClient = (typeof agentClients)[number];
export const claudeConnectors = "https://claude.ai/customize/connectors";

export function agentSetup(client: AgentClient, endpoint: string | null) {
  // A URL host can contain shell operators. Only interpolate ordinary DNS and IP literals.
  if (!endpoint || !/^https?:\/\/(?:[a-z0-9._-]+|\[[a-f0-9:]+\])(?::\d+)?\/mcp$/i.test(endpoint))
    return null;
  const url = new URL(endpoint);
  const arg = url.hostname.startsWith("[") ? `'${endpoint}'` : endpoint;
  switch (client) {
    case "Claude Code":
      return `claude mcp add --scope user --transport http tangow ${arg} && claude mcp login tangow`;
    case "Codex":
      return `codex mcp add tangow --url ${arg} && codex mcp login tangow`;
    case "Claude":
      return url.protocol === "https:" && !url.port && !isPrivateHostLiteral(url.hostname)
        ? endpoint
        : null;
    case "Other":
      return endpoint;
  }
}

export function agentHelp(client: AgentClient, mobile: boolean) {
  switch (client) {
    case "Claude":
      return /*i18n*/ "In Claude, add a custom connector with this address.";
    case "Other":
      return /*i18n*/ "Add this address as a remote MCP server in your app.";
    default:
      return mobile
        ? /*i18n*/ "Paste this in a terminal on your computer. Your browser will open so you can choose what to allow."
        : /*i18n*/ "Paste this in a terminal. Your browser will open so you can choose what to allow.";
  }
}

type Access = { label: string; subline: string };

export function agentAccess(agent: ExternalAgent, memory: Access, configure: Access) {
  const rows = [];
  if (agent.scopes.includes("tangow:memory")) rows.push(memory);
  if (agent.scopes.includes("tangow:configure")) rows.push(configure);
  return rows;
}

export function agentDates(agent: ExternalAgent, locale: string, today: string, never: string) {
  const connected = new Date(agent.createdAt);
  const last = agent.lastUsedAt ? new Date(agent.lastUsedAt) : null;
  const now = new Date();
  const day = (date: Date) =>
    date.toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
    });
  const usedToday = last?.toDateString() === now.toDateString();
  return {
    usedToday,
    connected: connected.toLocaleDateString(locale, { dateStyle: "medium" }),
    shortConnected: day(connected),
    lastUsed: last
      ? last.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
      : never,
    shortLastUsed: last
      ? usedToday
        ? last.toLocaleTimeString(locale, { timeStyle: "short" })
        : day(last)
      : never,
    summary: last ? (usedToday ? today : day(last)) : never,
  };
}
