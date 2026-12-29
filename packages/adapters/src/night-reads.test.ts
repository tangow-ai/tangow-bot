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

async function fixture(contentLimit: number) {
  const app = {
    id: "inbox",
    kind: "mcp" as const,
    name: "Inbox",
    spaceId: "home",
    space: "Home",
    nightRead: true,
  };
  const archive = { ...app, id: "archive", name: "Archive" };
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
    mcpServer: { findMany: async () => [app, archive] },
  };
  const tool = (name: string): ConnectorTool => ({
    name,
    readOnly: true,
    description: name,
    route: { connectorId: "mcp", resourceId: app.id, toolName: name },
    inputSchema: { type: "object", properties: { page: { type: "integer" } } },
  });
  const entries = catalogEntries([
    {
      ...tool("list_mail"),
      name: "mcp__inbox__list_mail",
      inputSchema: { type: "object", properties: {}, description: "x".repeat(4_000) },
    },
    {
      ...tool("list_mail"),
      name: "mcp__disabled__list_mail",
      route: { connectorId: "mcp", resourceId: "disabled", toolName: "list_mail" },
    },
    ...[app, archive].map(({ id }) => ({
      ...tool("list_files_here"),
      name: `mcp__${id}__list_files_here`,
      route: { connectorId: "mcp", resourceId: id, toolName: "list_files_here" },
    })),
    { ...tool("list_documents"), inputSchema: { type: "object", description: "x".repeat(20_000) } },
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
        const data = call.route?.toolName === "list_mail" ? "x".repeat(20_000) : { ok: true };
        yield { type: "result", data };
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
    [app, archive],
    contentLimit,
  );
  const load = (id: string) => execute("mcp_load_tool", { id }, "load");
  const call = (id: string, page: unknown = 1) =>
    execute("mcp_execute_tool", { id, arguments: { page } }, "call");
  const search = (query: string) => execute("mcp_search_tools", { query }, "search");
  return { load, call, search, dispatched };
}

it("loads usable night search hits and explains only local errors before dispatching confirmed reads", async () => {
  const { load, call, search, dispatched } = await fixture(80_000);
  const hits = await search("get");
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

it("keeps room for app content after searching and loading several schemas", async () => {
  const { search, load, call } = await fixture(1_000_000);
  for (let i = 0; i < 6; i++) expect((await search("mail")).tools[0].id).toBe("inbox:list_mail");
  for (let i = 0; i < 9; i++) expect(await load("list_mail")).toHaveProperty("inputSchema");
  for (let i = 0; i < 8; i++) expect(await call("inbox:list_mail")).toHaveProperty("data");
});

it("keeps loaded schemas whole and resolves aliases only among permitted tools", async () => {
  const { load, call, dispatched } = await fixture(80_000);
  expect(await load("list_documents")).toHaveProperty(
    "inputSchema.description",
    "x".repeat(20_000),
  );
  expect(await load("list_mail")).toHaveProperty("name", "mcp__inbox__list_mail");
  expect(await call("list_mail")).toMatchObject({ data: { truncated: true } });
  expect(dispatched).toEqual(["mcp__inbox__list_mail"]);
});

it("refuses an ambiguous short name and accepts the matching full name", async () => {
  const { call, dispatched } = await fixture(80_000);
  expect(await call("list_files_here")).toHaveProperty("error");
  expect(await call("mcp__archive__list_files_here")).toHaveProperty("data");
  expect(dispatched).toEqual(["mcp__archive__list_files_here"]);
});
