import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PreviewServer, ViteDevServer } from "vite";
import { createServer, preview } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const webRoot = path.join(root, "apps/web");

describe("Caddy routing of /mcp", () => {
  it.each(["Caddyfile.prod", "Caddyfile.cloudflare.example"])(
    "sends exactly /mcp to the API before the web fallback in %s",
    async (name) => {
      const text = await readFile(path.join(root, "infra/compose", name), "utf8");
      const block = (matcher: string) =>
        `\thandle ${matcher} {\n\t\treverse_proxy api:3100 {\n\t\t\timport deploy_retry\n\t\t}\n\t}\n`;
      expect(text).toContain(block("/mcp"));
      expect(text.indexOf(block("/mcp"))).toBeLessThan(text.indexOf("\thandle {\n"));
      expect(text).not.toMatch(/handle \/mcp[/*]/);
      expect(text.indexOf(block("/rpc/*"))).toBeGreaterThan(-1);
    },
  );
});

interface Hit {
  method?: string;
  url?: string;
  authorization?: string;
  body: string;
}

describe("Vite proxy of /mcp", () => {
  let api: http.Server;
  let outDir: string;
  let dev: ViteDevServer;
  let previewServer: PreviewServer;
  let hits: Hit[] = [];
  const bases = new Map<string, string>();
  const previousEnv = {
    api: process.env.API_PROXY_TARGET,
    host: process.env.TANGOW_HOST,
    lingui: process.env.LINGUI_CONFIG,
  };

  beforeAll(async () => {
    api = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      hits.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body: Buffer.concat(chunks).toString(),
      });
      res.end("api");
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    process.env.API_PROXY_TARGET = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    process.env.TANGOW_HOST = "127.0.0.1";
    process.env.LINGUI_CONFIG = path.join(webRoot, "lingui.config.ts");
    outDir = await mkdtemp(path.join(tmpdir(), "tangow-mcp-proxy-"));
    await writeFile(path.join(outDir, "index.html"), "<!doctype html><title>spa</title>");
    dev = await createServer({
      root: webRoot,
      server: { port: 0, strictPort: false },
      optimizeDeps: { noDiscovery: true, include: [] },
      logLevel: "silent",
    });
    await dev.listen();
    previewServer = await preview({
      root: webRoot,
      build: { outDir },
      preview: { port: 0, host: "127.0.0.1", strictPort: false },
      logLevel: "silent",
    });
    bases.set("dev", `http://127.0.0.1:${(dev.httpServer!.address() as AddressInfo).port}`);
    bases.set(
      "preview",
      `http://127.0.0.1:${(previewServer.httpServer.address() as AddressInfo).port}`,
    );
  }, 60_000);

  afterAll(async () => {
    await dev?.close();
    await previewServer?.close();
    await new Promise((resolve) => api?.close(resolve));
    if (outDir) await rm(outDir, { recursive: true, force: true });
    for (const [key, value] of [
      ["API_PROXY_TARGET", previousEnv.api],
      ["TANGOW_HOST", previousEnv.host],
      ["LINGUI_CONFIG", previousEnv.lingui],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it.each(["dev", "preview"])(
    "forwards /mcp with its query, credential and body on %s",
    async (name) => {
      hits = [];
      const base = bases.get(name)!;
      for (const target of ["/mcp", "/mcp?session=1"]) {
        const response = await fetch(`${base}${target}`, {
          method: "POST",
          headers: { authorization: "Bearer token-1", "content-type": "application/json" },
          body: '{"jsonrpc":"2.0"}',
        });
        expect(await response.text()).toBe("api");
      }
      expect(hits).toEqual([
        { method: "POST", url: "/mcp", authorization: "Bearer token-1", body: '{"jsonrpc":"2.0"}' },
        {
          method: "POST",
          url: "/mcp?session=1",
          authorization: "Bearer token-1",
          body: '{"jsonrpc":"2.0"}',
        },
      ]);
    },
  );

  it.each(["dev", "preview"])("forwards OAuth discovery to the API on %s", async (name) => {
    hits = [];
    const base = bases.get(name)!;
    const paths = [
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server/api/auth",
    ];
    for (const target of paths) {
      expect(await fetch(`${base}${target}`).then((response) => response.text())).toBe("api");
    }
    expect(hits.map((hit) => hit.url)).toEqual(paths);
  });

  it.each(["dev", "preview"])("keeps other /mcp paths on the web app on %s", async (name) => {
    hits = [];
    const base = bases.get(name)!;
    for (const target of ["/mcp/", "/mcpx", "/mcp/oauth/callback"]) {
      await fetch(`${base}${target}`).then((response) => response.text());
    }
    expect(hits).toEqual([]);
  });

  it("refuses framing of the sign-in and authorization pages only", async () => {
    const framing = async (target: string) =>
      (await fetch(`${bases.get("preview")}${target}`)).headers.get("content-security-policy");
    for (const target of [
      "/oauth/consent?client_id=a",
      "/oauth/space",
      "/sign-in?redirect=/app",
      "/sign-in/",
      "/Sign-In",
      "/%6Fauth/consent",
    ]) {
      expect.soft(await framing(target), target).toBe("frame-ancestors 'none'");
    }
    for (const target of ["/", "/app/bots", "/mcp/oauth/callback"]) {
      expect.soft(await framing(target), target).toBeNull();
    }
  });
});
