import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { createApp } from "../../../apps/api/src/app.ts";

type AppHandles = Awaited<ReturnType<typeof createApp>>;

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeWithDatabase = hasDb ? describe : describe.skip;

describeWithDatabase("MCP when the auth origin is not the web origin", () => {
  let handles: AppHandles;
  const dataDir = mkdtempSync(path.join(tmpdir(), "tangow-mcp-split-"));

  beforeAll(async () => {
    const { createApp } = await import("../../../apps/api/src/app.ts");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      webOrigin: "http://127.0.0.1:5173",
      authUrl: "http://127.0.0.1:3100",
    });
  });

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("does not register MCP clients", async () => {
    const response = await handles.app.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Local test client",
        redirect_uris: ["http://127.0.0.1:43111/callback"],
        token_endpoint_auth_method: "none",
      }),
    });
    expect(response.status).toBe(404);
  });

  it("advertises neither the MCP resource nor its discovery", async () => {
    const mcp = await handles.app.request("/mcp", { method: "POST" });
    const discovery = await handles.app.request("/.well-known/oauth-protected-resource/mcp");
    expect(mcp.status).toBe(404);
    expect(discovery.status).toBe(404);
  });
});
