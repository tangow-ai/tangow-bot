import type { McpGrantResult, McpGrants } from "@tangow/auth";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { MAX_RPC_REQUEST_BYTES } from "../request-body-limit.js";
import type { createRouter } from "../router.js";
import { mountMcp } from "./http.js";

const METADATA = "https://tangow.example.com/.well-known/oauth-protected-resource/mcp";
const BASE = `Bearer resource_metadata="${METADATA}"`;
const OK: McpGrantResult = {
  status: 200,
  grantId: "grant-1",
  userId: "user-1",
  spaceId: "space-1",
  email: "ana@tangow.test",
  isDeploymentOwner: false,
  scopes: ["tangow:configure"],
};
const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
};

async function mounted(lookup: (token: string) => Promise<McpGrantResult> = async () => OK) {
  const resolveMcpGrant = vi.fn(lookup);
  const recordMcpUse = vi.fn(async (_grantId: string) => undefined);
  const grants: McpGrants = { resourceMetadataUrl: METADATA, resolveMcpGrant, recordMcpUse };
  const app = new Hono();
  await mountMcp(app, {
    grants,
    memory: {} as import("./memory.js").MemoryAccess,
    router: {} as ReturnType<typeof createRouter>,
    trusted: (origin) => origin === "https://tangow.example.com",
  });
  const send = (init: RequestInit & { headers?: Record<string, string> } = {}) =>
    app.request("/mcp", {
      method: "POST",
      body: JSON.stringify(INITIALIZE),
      ...init,
      headers: {
        authorization: "Bearer token-1",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...init.headers,
      },
    });
  return { app, send, resolveMcpGrant, recordMcpUse };
}

describe("MCP endpoint admission", () => {
  it("challenges a missing credential without a lookup", async () => {
    const { app, resolveMcpGrant } = await mounted();
    const response = await app.request("/mcp", { method: "POST", body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(BASE);
    expect(resolveMcpGrant).not.toHaveBeenCalled();
  });

  it.each([
    "Basic dG9rZW4=",
    "Bearer",
    "Bearer ",
    "Bearer a b",
    "Bearer tok,Bearer tok2",
    "Bearer tok=x",
  ])("rejects the malformed credential %j before any lookup", async (authorization) => {
    const { send, resolveMcpGrant } = await mounted();
    const response = await send({ headers: { authorization } });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(`${BASE}, error="invalid_token"`);
    expect(resolveMcpGrant).not.toHaveBeenCalled();
  });

  it("looks the token up once, unchanged, and ignores cookies and space hints", async () => {
    const { send, resolveMcpGrant } = await mounted();
    const response = await send({
      headers: {
        authorization: "bearer  Ab.c-_~+/9==",
        cookie: "s=1",
        "x-tangow-space-id": "other",
      },
    });
    expect(response.status).toBe(200);
    expect(resolveMcpGrant).toHaveBeenCalledExactlyOnceWith("Ab.c-_~+/9==");
  });

  it.each([
    [{ status: 401 }, 401, `${BASE}, error="invalid_token"`],
    [
      { status: 403 },
      403,
      `${BASE}, error="insufficient_scope", scope="tangow:configure tangow:memory"`,
    ],
    [{ status: 503 }, 503, null],
    [{ ...OK, grantId: "" }, 503, null],
    [{ ...OK, email: "not-an-email" }, 503, null],
  ] as const)("maps the lookup result %j to %i", async (result, status, challenge) => {
    const { send } = await mounted(async () => result as McpGrantResult);
    const response = await send();
    expect(response.status).toBe(status);
    expect(response.headers.get("www-authenticate")).toBe(challenge);
    expect(await response.text()).toBe("");
  });

  it("answers 503 when the lookup rejects", async () => {
    const { send } = await mounted(async () => {
      throw new Error("db down");
    });
    expect((await send()).status).toBe(503);
  });

  it("checks the method only after admission", async () => {
    const { app, send } = await mounted();
    expect((await app.request("/mcp", { method: "GET" })).status).toBe(401);
    const response = await send({ method: "GET", body: undefined });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("serves exactly /mcp", async () => {
    const { app } = await mounted();
    expect((await app.request("/mcp/", { method: "POST" })).status).toBe(404);
  });
});

describe("MCP endpoint origins", () => {
  it("refuses an empty or untrusted Origin before CORS, even on preflight", async () => {
    const { app, resolveMcpGrant } = await mounted();
    for (const origin of ["", "https://evil.example"]) {
      for (const method of ["OPTIONS", "POST"]) {
        const response = await app.request("/mcp", { method, headers: { origin } });
        expect(response.status).toBe(403);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(response.headers.get("www-authenticate")).toBeNull();
      }
    }
    expect(resolveMcpGrant).not.toHaveBeenCalled();
  });

  it("answers a trusted preflight itself and a missing Origin without CORS", async () => {
    const { app, resolveMcpGrant } = await mounted();
    const trusted = await app.request("/mcp", {
      method: "OPTIONS",
      headers: { origin: "https://tangow.example.com", "access-control-request-method": "POST" },
    });
    expect(trusted.status).toBe(204);
    expect(Object.fromEntries(trusted.headers)).toMatchObject({
      "access-control-allow-origin": "https://tangow.example.com",
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "Authorization,Content-Type,Accept,MCP-Protocol-Version",
    });
    expect(trusted.headers.get("vary")).toContain("Origin");
    expect(trusted.headers.get("access-control-max-age")).toBeNull();
    const bare = await app.request("/mcp", { method: "OPTIONS" });
    expect(bare.status).toBe(204);
    expect(bare.headers.get("access-control-allow-origin")).toBeNull();
    expect(resolveMcpGrant).not.toHaveBeenCalled();
  });

  it("adds CORS headers to error replies for a trusted Origin", async () => {
    const { app } = await mounted();
    const response = await app.request("/mcp", {
      method: "POST",
      headers: { origin: "https://tangow.example.com" },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://tangow.example.com");
    expect(response.headers.get("access-control-expose-headers")).toBe("WWW-Authenticate");
  });
});

describe("MCP endpoint requests", () => {
  it("limits the body after admission and rejects invalid JSON as a parse error", async () => {
    const { send, app } = await mounted();
    const big = await send({ headers: { "content-length": String(MAX_RPC_REQUEST_BYTES + 1) } });
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "Request body is too large." });
    expect((await app.request("/mcp", { method: "POST", body: "x".repeat(10) })).status).toBe(401);

    const invalid = await send({ body: "{nope" });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: Invalid JSON" },
    });
  });

  it("initializes statelessly and records one use per accepted request", async () => {
    const { send, recordMcpUse } = await mounted();
    const initialized = await send();
    expect(initialized.status).toBe(200);
    expect(initialized.headers.get("mcp-session-id")).toBeNull();
    const body = await initialized.json();
    expect(body.result).toMatchObject({
      serverInfo: { name: "tangow", version: expect.any(String) },
      instructions: expect.stringContaining("cannot send a message"),
    });
    const notified = await send({
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(notified.status).toBe(202);
    expect(recordMcpUse.mock.calls).toEqual([["grant-1"], ["grant-1"]]);
  });

  it("does not record use for refused requests, nor fail on an accounting error", async () => {
    const { send, recordMcpUse } = await mounted();
    expect((await send({ body: JSON.stringify({ not: "json-rpc" }) })).status).toBe(400);
    expect(recordMcpUse).not.toHaveBeenCalled();
    recordMcpUse.mockRejectedValueOnce(new Error("accounting"));
    expect((await send()).status).toBe(200);
  });

  it("defaults omitted arguments on a single call but rejects batches before dispatch", async () => {
    const { send, recordMcpUse } = await mounted();
    const call = (id: number) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "get_team_design_guide" },
    });
    const single = await (await send({ body: JSON.stringify(call(2)) })).json();
    expect(single.result.content[0].text).toContain("name: team-design");
    const batch = await send({ body: JSON.stringify([call(2), call(3)]) });
    expect(batch.status).toBe(400);
    expect(await batch.json()).toMatchObject({ error: { code: -32600 } });
    expect(recordMcpUse).toHaveBeenCalledTimes(1);
  });
});
