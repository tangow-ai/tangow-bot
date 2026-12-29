import type {
  AdapterContext,
  ConnectorCall,
  ConnectorProvider,
  ConnectorTool,
} from "@tangow/adapter-kit";
import type { ActionApprovalRule } from "@tangow/core";
import {
  connectorKindFromToolName,
  connectorToolEffect,
  readOutboundCall,
  resolveActionApprovalDetail,
  secretRedactor,
} from "@tangow/core";
import { nightApps } from "@tangow/db";
import { getLogger } from "@tangow/logging";
import { BUILTIN_AGENT_TOOL_NAMES } from "./builtin-tools.js";
import { selectAccount, toolkitAccounts } from "./composio-connector.js";
import { sanitizeConnectorError } from "./connector-safety.js";
import type { HarnessDeps } from "./harness-registry.js";
import {
  CATALOG_SEARCH,
  CatalogArgumentError,
  CatalogLookupError,
  catalogEntries,
  executeLazyCatalogControl,
  isCatalogLookup,
  isLazyCatalogControlRoute,
  loadCatalogEntry,
  parseConnectorToolArgs,
  schemaFitsCatalog,
} from "./lazy-tool-catalog.js";
import { memoryLabels } from "./memory-tools.js";
import { connectedAccount, loadRunConnections } from "./run-connections.js";
import { classifyToolEffect } from "./tool-approval-classification.js";

const refused = { error: "Unavailable for night reading." };

export async function nightReads(
  deps: HarnessDeps,
  connector: ConnectorProvider,
  context: AdapterContext,
  secrets: string[],
  apps: Awaited<ReturnType<typeof nightApps>>,
  contentLimit: number,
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
        consequential: false,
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
  function decisionFor(tool: ConnectorTool) {
    const action = { name: tool.name, readOnly: tool.readOnly, personApp: true };
    return provider ? connectorToolEffect(action) : connectorToolEffect(action, "unavailable");
  }
  function available(tool: ConnectorTool, decision = decisionFor(tool)): ConnectorTool[] {
    const route = tool.route;
    if (
      !route?.resourceId ||
      BUILTIN_AGENT_TOOL_NAMES.has(tool.name) ||
      decision.effect === "consequential"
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
  type Entries = ReturnType<typeof catalogEntries>;
  const catalogs = new Map<string, { entries: Entries; searchable: Entries }>();
  for (const { catalog, route } of discovered) {
    if (!catalog || !route) continue;
    const entries = catalogEntries(catalog.flatMap((e) => available(e.tool)));
    catalogs.set(route.connectorId, { entries, searchable: entries.filter(schemaFitsCatalog) });
  }
  const tools = discovered.flatMap((t) => {
    if (!isLazyCatalogControlRoute(t.route)) return available(t);
    if (!permittedByRules(t, spaceId, initial)) return [];
    const entries = catalogs.get(t.route!.connectorId)?.searchable;
    return entries?.length ? [t.catalog ? { ...t, catalog: entries } : t] : [];
  });
  const readable = new Set<string>();
  for (const offered of tools) {
    for (const tool of offered.catalog?.map((entry) => entry.tool) ?? [offered]) {
      const route = tool.route;
      if (!route?.resourceId) continue;
      if (route.connectorId === "mcp") {
        readable.add(route.resourceId);
      } else {
        for (const { connectionId } of toolkitAccounts(route.resourceId, context)) {
          if (allowed(tool, connectionId, initial)) readable.add(connectionId);
        }
      }
    }
  }
  const read = new Set<string>();
  let remaining = contentLimit;
  const redact = secretRedactor(secrets);
  function resultData(data: unknown, kind: "content" | "search" | "schema") {
    const raw = redact(JSON.stringify(data) ?? "null");
    if (kind === "schema") return JSON.parse(raw);
    let size = Math.min(16_000, raw.length);
    if (kind === "content") {
      size = Math.min(size, remaining);
      remaining -= size;
    }
    return size < raw.length ? { excerpt: raw.slice(0, size), truncated: true } : JSON.parse(raw);
  }
  async function execute(name: string, args: Record<string, unknown>, executionId: string) {
    const offered = tools.find((t) => t.name === name);
    let loggedTool = offered;
    function fail(
      reason:
        | "budget_reached"
        | "unknown_tool"
        | "schema_too_large"
        | "invalid_arguments"
        | "writes"
        | "not_permitted"
        | "connector_error",
      result = refused,
      source?: string,
    ) {
      const route = loggedTool?.route;
      getLogger().warn("memory.night.read.failed", {
        connectorId: route?.connectorId,
        tool: isLazyCatalogControlRoute(route) ? loggedTool?.name : route?.toolName,
        reason,
        source,
      });
      return result;
    }
    if (!remaining && !isCatalogLookup(offered?.route))
      return fail("budget_reached", {
        error:
          "Reading limit reached. Save partial journals and derive insights from the journals.",
      });
    function unavailable() {
      // A caller can still try a write filtered out of the tools or catalog it was shown.
      const original = discovered.find((t) => t.name === name);
      const hidden = original?.catalog
        ? original.catalog.find((entry) => entry.id === args.id)?.tool
        : original;
      if (hidden?.route?.resourceId) {
        const decision = decisionFor(hidden);
        loggedTool = hidden;
        if (decision.effect === "consequential") return fail("writes", refused, decision.source);
      }
      return fail("not_permitted");
    }
    if (!offered?.route) return unavailable();
    const input: ConnectorCall = { tool: name, route: offered.route, args, executionId };
    try {
      if (
        isLazyCatalogControlRoute(input.route) &&
        !permittedByRules(offered, spaceId, await rules())
      )
        return fail("not_permitted");
      if (isCatalogLookup(input.route)) {
        const catalog = catalogs.get(offered.route.connectorId)!;
        const search = offered.route.toolName === CATALOG_SEARCH;
        const entries = search ? catalog.searchable : catalog.entries;
        input.args = parseConnectorToolArgs(offered.inputSchema, args);
        for await (const event of executeLazyCatalogControl(input, entries, () => {
          throw new Error("Lookup only");
        })) {
          if (event.type !== "result") continue;
          const result = resultData(event.data, search ? "search" : "schema");
          return result.error ? fail("unknown_tool", result) : result;
        }
        return fail("not_permitted");
      }
      if (offered.catalog) {
        // Resolve aliases within the permitted catalog before the connector sees the full catalog.
        if (typeof args.id !== "string") return unavailable();
        const { id } = loadCatalogEntry(catalogs.get(offered.route.connectorId)!.entries, args);
        input.args = { ...args, id };
      }
      const resolved = await connector.resolveCall?.(input, context);
      if (!resolved && isLazyCatalogControlRoute(input.route)) return fail("not_permitted");
      const tool = resolved?.tool ?? offered;
      loggedTool = tool;
      const call = resolved?.call ?? {
        ...input,
        args: parseConnectorToolArgs(tool.inputSchema, args),
      };
      const route = call.route;
      const decision = decisionFor(tool);
      if (decision.effect === "consequential") return fail("writes", refused, decision.source);
      if (
        !route?.resourceId ||
        !available(tool, decision).length ||
        route.resourceId !== tool.route?.resourceId ||
        route.toolName !== tool.route?.toolName ||
        route.connectorId !== tool.route?.connectorId
      )
        return fail("not_permitted");
      const id =
        route.connectorId === "mcp"
          ? route.resourceId
          : selectAccount(route.resourceId, call.args.composio_account, context).selected
              ?.connectionId;
      if (
        !id ||
        readOutboundCall({ toolName: route.toolName, args: call.args }, providers).kind !== "none"
      )
        return fail("not_permitted");
      if (decision.effect === "ask_model") {
        const classified = await classifyToolEffect({
          provider: provider ?? undefined,
          call: { publicName: name, tool, args: call.args },
          context,
          secrets,
        });
        signal.throwIfAborted();
        const final = connectorToolEffect(
          { name: tool.name, readOnly: tool.readOnly, personApp: true },
          classified.ok ? classified.effect : "unavailable",
        );
        if (final.effect === "consequential") return fail("writes", refused, final.source);
      }
      const owner = await prisma.user.findFirst({
        where: { id: userId, primaryBotId: context.botId, dreamOn: true },
        select: { id: true },
      });
      if (!owner) return fail("not_permitted");
      const live = await nightApps(prisma, userId);
      if (!live.some((a) => a.id === id && a.nightRead) || !allowed(tool, id, await rules()))
        return fail("not_permitted");
      signal.throwIfAborted();
      for await (const event of connector.execute({ ...call, connectionId: id }, context)) {
        if (event.type === "error") break;
        if (event.type !== "result") continue;
        const data = resultData(event.data, "content");
        read.add(id);
        return { app: byId.get(id), data };
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CatalogLookupError)
        return isCatalogLookup(input.route)
          ? fail(error.reason, { error: error.message })
          : unavailable();
      if (error instanceof CatalogArgumentError)
        return fail("invalid_arguments", { error: sanitizeConnectorError(error, secrets) });
    }
    return fail("connector_error");
  }
  return { tools, labels, byId, readable, read, execute };
}
