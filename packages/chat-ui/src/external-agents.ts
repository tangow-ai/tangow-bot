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
      return `claude mcp add --scope user --transport http tangow ${arg}; claude mcp login tangow`;
    case "Codex":
      return `codex mcp add tangow --url ${arg}`;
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

// These IDs also name the permissions on the OAuth consent page.
export const agentPermissions = [
  {
    scope: "tangow:memory",
    label: /*i18n*/ "Read your memory",
    subline: /*i18n*/ "Your memories and your conversations with your bots, in all your spaces.",
  },
  {
    scope: "tangow:chat",
    label: /*i18n*/ "Talk to your primary bot",
    subline:
      /*i18n*/ "It acts with your apps and bots, in all your spaces. What you always allow happens without asking.",
  },
  {
    scope: "tangow:configure",
    label: /*i18n*/ "Configure {spaceName}",
    subline:
      /*i18n*/ "View, create and update your bots, channels, routines and skills in this space.",
  },
] as const;

export function agentAccess(
  agent: ExternalAgent,
  translate: (message: string, values?: Record<string, string>) => string,
) {
  return agentPermissions
    .filter(({ scope }) => agent.scopes.includes(scope))
    .map(({ label, subline }) => ({
      label: translate(label, { spaceName: agent.spaceName }),
      subline: translate(subline),
    }));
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
