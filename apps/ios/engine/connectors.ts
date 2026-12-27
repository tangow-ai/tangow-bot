import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, MessageBlock } from "@tangow/contracts";
import {
  CLAUDE_CODE_PROVIDER,
  characterById,
  claudeCodeChoices,
  PRIMARY_BOT_SPAWN_KEY,
} from "@tangow/contracts";
import {
  buildFeaturedConnectorTiles,
  CONNECTION_CATALOG_PAGE_SIZE,
  filterConnectionCatalogItems,
  humanizeToolName,
} from "@tangow/core";
import { deriveMcpApp } from "@tangow/core/mcp-app";
import { appConnectPresentation } from "expo-app-connect";
import { computerReply, maintenance } from "./maintenance.js";
import { modelRequest } from "./models.js";
import { unwrap, wire } from "./wire.js";

type In = InferContractRouterInputs<typeof appContract>;
type Out = InferContractRouterOutputs<typeof appContract>;
type Connections = Out["connections"];
type Servers = Out["mcp"]["servers"];
type Server = Servers["create"];

export function connectionPrompt(
  b: Extract<MessageBlock, { kind: "app_connect" }>,
  id: string,
  botId?: string,
) {
  const view = appConnectPresentation(b);
  const connectorId = b.connectorId ?? "composio";
  return {
    kind: "connect",
    title: view.title,
    detail: view.description,
    key: view.showAuthorize ? JSON.stringify([id, connectorId, b.provider]) : "",
    status: view.hint ?? view.actionLabel,
    fields: [],
    actions: [],
    settled: view.connected,
    connector: { connectorId, provider: b.provider, name: b.name, botId },
  };
}

export function catalog(items: string, rows: string, query: string, pages: number) {
  const all = unwrap<Connections["catalog"]>(items);
  const accounts = unwrap<Connections["list"]>(rows).filter(
    (a) => a.status === "connected" || a.status === "pending",
  );
  function app(item: Connections["catalog"][number]) {
    const { connectorId, slug: provider, name } = item;
    const matches = accounts.filter(
      (a) => a.connectorId === connectorId && a.provider === provider,
    );
    const count = matches.filter((a) => a.status === "connected").length;
    return {
      connectorId,
      provider,
      name,
      connected: item.connected || count > 0,
      displayName: count ? `${name} ${count + 1}` : name,
      accounts: matches.map(({ id, displayName, status }) => ({
        id,
        name: displayName,
        pending: status === "pending",
      })),
    };
  }
  const filtered = filterConnectionCatalogItems(all, query);
  const limit = pages * CONNECTION_CATALOG_PAGE_SIZE;
  return JSON.stringify({
    empty: !all.length,
    installed: all.map(app).filter((a) => a.connected || a.accounts.length),
    featured:
      query.trim() || !all.length
        ? []
        : buildFeaturedConnectorTiles(all).map(({ id, label, item }) => ({
            id,
            label,
            app: item && app(item),
          })),
    results: filtered.slice(0, limit).map(app),
    more: filtered.length > limit,
  });
}

function remote(s: Server) {
  const { id, name, endpoint, command, oauthStatus } = s;
  return {
    id,
    name,
    endpoint,
    host: endpoint ? new URL(endpoint).host : command,
    oauthStatus,
  };
}
export function connectorReply(path: string, raw: string) {
  if (path.startsWith("computer/")) return computerReply(path, raw);
  switch (path) {
    case "bots/get": {
      const bot = unwrap<Out["bots"]["get"]>(raw);
      return JSON.stringify({
        name: bot.name,
        avatarCharacter: characterById(bot.avatarCharacter).id,
        original: bot.spawnKey === PRIMARY_BOT_SPAWN_KEY,
      });
    }
    case "threads/messages":
      return JSON.stringify({
        empty: unwrap<Out["threads"]["messages"]>(raw).entries.length === 0,
      });
    case "connections/tools":
      return JSON.stringify(
        unwrap<Connections["tools"]>(raw).map(({ name, description }) => ({
          name: humanizeToolName(name),
          description,
        })),
      );
    case "connections/complete":
      return JSON.stringify(unwrap<Connections["complete"]>(raw).status);
    case "integrationSetup/get": {
      const s = unwrap<Out["integrationSetup"]["get"]>(raw);
      return JSON.stringify({
        needsSetup: s.needsSetup,
        web: s.webUrl,
        canConfigure: s.canConfigure,
        configured: s.providers.some((p) => p.id === "composio" && p.configured),
      });
    }
    case "bots/list":
      return JSON.stringify(
        unwrap<Out["bots"]["list"]>(raw)
          .filter((b) => b.isOwner && !b.archivedAt)
          .map(({ id, name }) => ({ id, name })),
      );
    case "mcp/servers/list":
      return JSON.stringify(unwrap<Servers["list"]>(raw).map(remote));
    case "mcp/servers/create":
      return JSON.stringify(remote(unwrap<Server>(raw)));
    case "mcp/oauth/begin":
      return JSON.stringify(unwrap<Out["mcp"]["oauth"]["begin"]>(raw).status);
    default:
      return JSON.stringify(unwrap(raw));
  }
}

export function connectorRequest(
  path: string,
  values: Record<string, string>,
  ids: string[],
  secret: string,
) {
  const { id = "", botId = "", connectorId = "", provider = "", name = "", endpoint = "" } = values;
  if (path.startsWith("computer/") || path.startsWith("agentSkills/"))
    return maintenance(path, values, ids);
  const connectionId = id,
    serverId = id;
  switch (path) {
    case "firstClaude":
      return wire("models/setDefault", {
        provider: CLAUDE_CODE_PROVIDER,
        modelId: claudeCodeChoices.models.defaultModel,
      } satisfies In["models"]["setDefault"]);
    case "bots/get":
    case "threads/messages":
    case "onboarding/start":
    case "onboarding/promptFocus":
      return wire(path, { botId });
    case "spaces/rename":
      return wire(path, { spaceId: id, name } satisfies In["spaces"]["rename"]);
    case "spaces/remove":
      return wire(path, { spaceId: id } satisfies In["spaces"]["remove"]);
    case "connections/begin":
      return wire(path, {
        connectorId,
        provider,
        displayName: name,
      } satisfies In["connections"]["begin"]);
    case "connections/tools":
      return wire(path, { connectorId, provider } satisfies In["connections"]["tools"]);
    case "connections/rename":
      return wire(path, { connectionId, displayName: name } satisfies In["connections"]["rename"]);
    case "connections/complete":
    case "connections/revoke":
      return wire(path, { connectionId } satisfies In["connections"]["complete"]);
    case "onboarding/appConnected":
      return wire(path, {
        connectorId,
        provider,
        botId,
      } satisfies In["onboarding"]["appConnected"]);
    case "integrationSetup/save":
      return wire(path, {
        provider: "composio",
        apiKey: secret,
      } satisfies In["integrationSetup"]["save"]);
    case "mcp/servers/create":
      return wire(path, {
        ...deriveMcpApp(endpoint),
        botIds: ids,
      } satisfies In["mcp"]["servers"]["create"]);
    case "mcp/servers/update":
      return wire(path, { id, secret } satisfies In["mcp"]["servers"]["update"]);
    case "mcp/servers/remove":
      return wire(path, { id } satisfies In["mcp"]["servers"]["remove"]);
    case "mcp/oauth/begin":
      return wire(path, {
        serverId,
        redirectUri: values.redirect ?? "",
      } satisfies In["mcp"]["oauth"]["begin"]);
    case "mcp/oauth/disconnect":
      return wire(path, { serverId } satisfies In["mcp"]["oauth"]["disconnect"]);
    case "mcp/assignments/replace": {
      const current = unwrap<Out["mcp"]["assignments"]["all"]>(values.links ?? "")
        .filter((a) => a.botId === botId && a.serverId !== id)
        .map(({ serverId, allowAllTools, allowedTools }) => ({
          serverId,
          allowAllTools,
          allowedTools,
        }));
      if (values.on === "true") current.push({ serverId, allowAllTools: true, allowedTools: [] });
      return wire(path, {
        botId,
        assignments: current,
      } satisfies In["mcp"]["assignments"]["replace"]);
    }
    case "mcp/assignments/all":
    case "mcp/servers/list":
    case "bots/list":
    case "connections/catalog":
    case "connections/list":
    case "integrationSetup/get":
      return wire(path, {});
    default:
      return modelRequest(path, values, secret);
  }
}
