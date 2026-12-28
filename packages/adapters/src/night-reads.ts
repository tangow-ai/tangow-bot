import type {
  AdapterContext,
  ConnectorCall,
  ConnectorProvider,
  ConnectorTool,
} from "@tangow/adapter-kit";
import type { ActionApprovalRule } from "@tangow/core";
import {
  connectorKindFromToolName,
  readOutboundCall,
  resolveActionApprovalDetail,
  secretRedactor,
} from "@tangow/core";
import { nightApps } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { BUILTIN_AGENT_TOOL_NAMES } from "./builtin-tools.js";
import { selectAccount, toolkitAccounts } from "./composio-connector.js";
import type { HarnessDeps } from "./harness-registry.js";
import {
  catalogEntries,
  executeLazyCatalogControl,
  isCatalogLookup,
  isLazyCatalogControlRoute,
  parseConnectorToolArgs,
} from "./lazy-tool-catalog.js";
import { memoryLabels } from "./memory-tools.js";
import { toolCallWrites } from "./primary-wakes.js";
import { connectedAccount, loadRunConnections } from "./run-connections.js";
import type { ToolEffect } from "./tool-approval-classification.js";
import { classifyToolEffect } from "./tool-approval-classification.js";

const refused = { error: "Unavailable for night reading." };

function writes(tool: ConnectorTool, effect?: ToolEffect) {
  return toolCallWrites({
    name: tool.name,
    route: tool.route,
    localTool: undefined,
    connectorTool: tool,
    viaConnector: true,
    personApp: true,
    effect,
  });
}

export async function nightReads(
  deps: HarnessDeps,
  connector: ConnectorProvider,
  context: AdapterContext,
  secrets: string[],
  apps: Awaited<ReturnType<typeof nightApps>>,
) {
  const { prisma } = deps;
  const { userId, spaceId, signal } = context;
  const labels = memoryLabels(
    apps.map((app) => {
      const name =
        app.kind === "connection" && app.accountName
          ? `${app.accountName} · ${app.name}`
          : app.name;
      return { id: app.id, name: `${name} (${app.space})` };
    }),
  );
  const byId = new Map([...labels].map(([label, id]) => [id, label]));
  const connections = (await loadRunConnections(prisma, context, true)).filter(
    (r) => r.status === "connected" && byId.has(r.id),
  );
  context = {
    ...context,
    allSpaces: true,
    nightRead: true,
    connectedConnections: connections.map(connectedAccount),
  };
  const providers = connections.map((c) => c.provider);
  const provider = await deps.decisionProviders?.resolve(spaceId, userId).catch(() => undefined);
  const rules = () =>
    prisma.actionApprovalRule.findMany({
      where: { createdByUserId: userId },
      select: { spaceId: true, effect: true, matchKind: true, matchValue: true },
    });
  const initial = await rules();
  function permittedByRules(tool: ConnectorTool, spaceId: string, policy: typeof initial) {
    const toolName = tool.approvalScope?.toolName ?? tool.name;
    return (
      resolveActionApprovalDetail({
        toolName,
        connectorKind: connectorKindFromToolName(toolName, providers),
        rules: policy.filter((r) => r.spaceId === spaceId) as ActionApprovalRule[],
      }).decision === "allow"
    );
  }
  function allowed(tool: ConnectorTool, appId: string, policy: typeof initial) {
    const app = apps.find((a) => a.id === appId);
    if (!app || (app.kind === "mcp" ? "mcp" : "composio") !== tool.route?.connectorId) return false;
    return permittedByRules(tool, app.spaceId, policy);
  }
  function available(tool: ConnectorTool): ConnectorTool[] {
    const route = tool.route;
    if (
      !route?.resourceId ||
      BUILTIN_AGENT_TOOL_NAMES.has(tool.name) ||
      writes(tool, provider ? "read_only" : undefined)
    )
      return [];
    if (route.connectorId === "mcp") return allowed(tool, route.resourceId, initial) ? [tool] : [];
    if (route.connectorId !== "composio") return [];
    const accounts = toolkitAccounts(route.resourceId, context);
    const permitted = accounts.filter((a) => allowed(tool, a.connectionId, initial));
    if (!permitted.length) return [];
    if (permitted.length === accounts.length) return [tool];
    const properties = tool.inputSchema.properties as Record<string, unknown>;
    return [
      {
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...properties,
            composio_account: { type: "string", enum: permitted.map((a) => a.label) },
          },
        },
      },
    ];
  }
  const discovered = await connector.discoverTools(context);
  const catalogs = new Map<string, ReturnType<typeof catalogEntries>>();
  for (const { catalog, route } of discovered) {
    if (catalog && route)
      catalogs.set(route.connectorId, catalogEntries(catalog.flatMap((e) => available(e.tool))));
  }
  const tools = discovered.flatMap((t) => {
    if (!isLazyCatalogControlRoute(t.route)) return available(t);
    if (!permittedByRules(t, spaceId, initial)) return [];
    const entries = catalogs.get(t.route!.connectorId);
    return entries?.length ? [t.catalog ? { ...t, catalog: entries } : t] : [];
  });
  const read = new Set<string>();
  // Leave room for memory, conversation and reasoning even with a very large mailbox.
  let remaining = 80_000;
  const redact = secretRedactor(secrets);
  function bounded(data: unknown) {
    const raw = redact(JSON.stringify(data) ?? "null");
    const size = Math.min(remaining, 16_000, raw.length);
    remaining -= size;
    return size < raw.length ? { excerpt: raw.slice(0, size), truncated: true } : JSON.parse(raw);
  }
  async function execute(name: string, args: Record<string, unknown>, executionId: string) {
    const offered = tools.find((t) => t.name === name);
    if (!offered?.route || !remaining) return refused;
    const input: ConnectorCall = { tool: name, route: offered.route, args, executionId };
    try {
      if (
        isLazyCatalogControlRoute(input.route) &&
        !permittedByRules(offered, spaceId, await rules())
      )
        return refused;
      if (isCatalogLookup(input.route)) {
        const entries = catalogs.get(offered.route.connectorId)!;
        for await (const event of executeLazyCatalogControl(input, entries, () => {
          throw new Error("Lookup only");
        })) {
          if (event.type === "result") return bounded(event.data);
        }
        return refused;
      }
      if (offered.catalog && !offered.catalog.some((e) => e.id === args.id)) return refused;
      const resolved = await connector.resolveCall?.(input, context);
      if (!resolved && isLazyCatalogControlRoute(input.route)) return refused;
      const tool = resolved?.tool ?? offered;
      const call = resolved?.call ?? {
        ...input,
        args: parseConnectorToolArgs(tool.inputSchema, args),
      };
      const route = call.route;
      if (
        !route?.resourceId ||
        !available(tool).length ||
        route.resourceId !== tool.route?.resourceId ||
        route.toolName !== tool.route?.toolName ||
        route.connectorId !== tool.route?.connectorId
      )
        return refused;
      const id =
        route.connectorId === "mcp"
          ? route.resourceId
          : selectAccount(route.resourceId, call.args.composio_account, context).selected
              ?.connectionId;
      if (
        !id ||
        readOutboundCall({ toolName: route.toolName, args: call.args }, providers).kind !== "none"
      )
        return refused;
      const effect =
        tool.readOnly === undefined
          ? await classifyToolEffect({
              provider: provider ?? undefined,
              call: { publicName: name, tool, args: call.args },
              context,
              secrets,
            })
          : undefined;
      if (writes(tool, effect?.ok ? effect.effect : undefined)) return refused;
      const owner = await prisma.user.findFirst({
        where: { id: userId, primaryBotId: context.botId, dreamOn: true },
        select: { id: true },
      });
      if (!owner) return refused;
      const live = await nightApps(prisma, userId);
      if (!live.some((a) => a.id === id && a.nightRead) || !allowed(tool, id, await rules()))
        return refused;
      signal.throwIfAborted();
      for await (const event of connector.execute({ ...call, connectionId: id }, context)) {
        if (event.type === "error") break;
        if (event.type !== "result") continue;
        const data = bounded(event.data);
        read.add(id);
        return { app: byId.get(id), data };
      }
    } catch {
      signal.throwIfAborted();
    }
    getLogger().warn("memory.night.read.failed", { tool: name });
    return refused;
  }
  return { tools, labels, byId, read, execute };
}
