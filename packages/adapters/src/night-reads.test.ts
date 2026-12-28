import type { ConnectorTool } from "@tangow/adapter-kit";
import { expect, it } from "vitest";
import { FakeDecisionProvider } from "./fake-decision.js";
import type { HarnessDeps } from "./harness-registry.js";
import {
  catalogEntries,
  lazyCatalogTools,
  resolveCatalogCall,
  SELECTED_SCHEMA_MAX_BYTES,
} from "./lazy-tool-catalog.js";
import { nightReads } from "./night-reads.js";

it("loads usable night search hits and explains only local errors before dispatching confirmed reads", async () => {
  const app = {
    id: "inbox",
    kind: "mcp" as const,
    name: "Inbox",
    spaceId: "home",
    space: "Home",
    nightRead: true,
  };
  const prisma = {
    user: { findFirst: async () => ({}) },
    spaceMember: {
      findFirst: async () => null,
      findMany: async () => [
        { space: { id: app.spaceId, name: app.space, organization: { name: "Team" } } },
      ],
    },
    connection: { findMany: async () => [] },
    actionApprovalRule: { findMany: async () => [] },
    mcpServer: { findMany: async () => [app] },
  };
  const tool = (name: string): ConnectorTool => ({
    name,
    readOnly: true,
    description: name,
    route: { connectorId: "mcp", resourceId: app.id, toolName: name },
    inputSchema: { type: "object", properties: { page: { type: "integer" } } },
  });
  const entries = catalogEntries([
    tool("search_public_and_private"),
    tool("get_a_commit"),
    tool("create_report"),
    { ...tool("get_large"), inputSchema: { description: "x".repeat(SELECTED_SCHEMA_MAX_BYTES) } },
  ]);
  const decision = new FakeDecisionProvider({
    script: ["read_only", "consequential"].map((choice) => ({
      answers: {
        effect: { type: "choice" as const, choice, confidence: 1, probabilities: { [choice]: 1 } },
      },
    })),
  });
  const dispatched: string[] = [];
  const { execute } = await nightReads(
    { prisma, decisionProviders: { resolve: async () => decision } } as unknown as HarnessDeps,
    {
      describe() {
        throw new Error("Unused");
      },
      async discoverTools() {
        return lazyCatalogTools("mcp", "mcp", "Tools", entries);
      },
      async resolveCall(call) {
        return resolveCatalogCall(call, entries);
      },
      async *execute(call) {
        dispatched.push(call.tool);
        if (call.args.page === 2) throw new Error("private provider details");
        yield { type: "result", data: { ok: true } };
      },
    },
    {
      spaceId: app.spaceId,
      userId: "owner",
      operationId: "review",
      traceId: "review",
      signal: new AbortController().signal,
    },
    [],
    [app],
  );
  const load = (id: string) => execute("mcp_load_tool", { id }, "load");
  const call = (id: string, page: unknown = 1) =>
    execute("mcp_execute_tool", { id, arguments: { page } }, "call");
  const hits = await execute("mcp_search_tools", { query: "get" }, "search");
  expect(hits.tools.map((hit: { name: string }) => hit.name)).toEqual(["get_a_commit"]);
  const { id } = hits.tools[0];
  expect(await load(id)).toMatchObject({ name: "get_a_commit" });
  expect(await load("get_large")).toMatchObject({ error: "Tool schema is too large" });
  expect(await load("missing")).toMatchObject({ error: expect.stringContaining("unknown") });
  expect(await call(id, "bad")).toMatchObject({ error: expect.stringContaining("page") });
  expect(await call(id)).toMatchObject({ data: { ok: true } });
  const refusal = { error: "Unavailable for night reading." };
  expect(await call("inbox:create_report")).toEqual(refusal);
  expect(await call("inbox:search_public_and_private", 2)).toEqual(refusal);
  expect(dispatched).toEqual(["get_a_commit", "search_public_and_private"]);
});
