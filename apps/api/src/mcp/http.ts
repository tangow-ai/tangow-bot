import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createMcpHandler,
  isLegacyRequest,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { MANAGED_SKILLS_ROOT } from "@tangow/adapters";
import type { McpGrants } from "@tangow/auth";
import { MCP_ACCESS_SCOPES, MCP_CHAT_SCOPE, MCP_CONFIGURE_SCOPE } from "@tangow/auth";
import { ActorSchema } from "@tangow/contracts";
import { getLogger } from "@tangow/logging";
import type { Context, Hono } from "hono";
import { cors } from "hono/cors";
import { MAX_RPC_REQUEST_BYTES, requestBodyLimit } from "../request-body-limit.js";
import type { createRouter } from "../router.js";
import type { ChatDeps } from "./conversation.js";
import type { MemoryAccess } from "./memory.js";
import { INSTRUCTIONS } from "./schemas.js";
import { registerTools } from "./tools.js";

const BEARER = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i;

export interface McpDeps {
  grants: McpGrants;
  memory: MemoryAccess;
  chat: ChatDeps;
  router: ReturnType<typeof createRouter>;
  trusted: (origin: string) => boolean;
}

export async function mountMcp(app: Hono, deps: McpDeps): Promise<void> {
  const { grants, router, trusted } = deps;
  const file = "create-bot/SKILL.md";
  const skill = await readFile(join(MANAGED_SKILLS_ROOT, file), "utf8");
  const configuration = await readFile(
    new URL("./skills/create-bot/configuration.md", import.meta.url),
    "utf8",
  );
  const guide = `${skill}\n${configuration}`;
  const skills = await SkillsExtension.load(memorySkillFiles({ [file]: guide }));
  const { version } = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  const limit = requestBodyLimit(MAX_RPC_REQUEST_BYTES);
  const challenge = (suffix = "") =>
    `Bearer resource_metadata="${grants.resourceMetadataUrl}"${suffix}`;
  const unauthorized = (c: Context, suffix?: string) => {
    c.header("WWW-Authenticate", challenge(suffix));
    return c.body(null, 401);
  };
  const routeCors = cors({
    origin: (origin) => origin,
    credentials: true,
    allowMethods: ["POST"],
    allowHeaders: [
      "Authorization",
      "Content-Type",
      "Accept",
      "MCP-Protocol-Version",
      "Mcp-Method",
      "Mcp-Name",
    ],
    exposeHeaders: ["WWW-Authenticate"],
  });

  app.all(
    "/mcp",
    async (c, next) => {
      const origin = c.req.raw.headers.get("origin");
      if (origin === null) return next();
      if (origin === "" || !trusted(origin)) return c.body(null, 403);
      return routeCors(c, next);
    },
    async (c) => {
      const request = c.req.raw;
      if (request.method === "OPTIONS") return c.body(null, 204);

      const authorization = request.headers.get("authorization");
      if (authorization === null) return unauthorized(c);
      const token = BEARER.exec(authorization)?.[1];
      if (token === undefined) return unauthorized(c, ', error="invalid_token"');

      let grant: Awaited<ReturnType<McpGrants["resolveMcpGrant"]>>;
      try {
        grant = await grants.resolveMcpGrant(token);
      } catch {
        return c.body(null, 503);
      }
      if (grant.status === 401) return unauthorized(c, ', error="invalid_token"');
      if (grant.status === 403) {
        c.header(
          "WWW-Authenticate",
          challenge(`, error="insufficient_scope", scope="${MCP_ACCESS_SCOPES.join(" ")}"`),
        );
        return c.body(null, 403);
      }
      if (grant.status !== 200) return c.body(null, 503);
      const parsed = ActorSchema.safeParse({
        userId: grant.userId,
        spaceId: grant.spaceId,
        email: grant.email,
        isDeploymentOwner: grant.isDeploymentOwner,
      });
      if (!parsed.success || !grant.grantId) return c.body(null, 503);
      const actor = parsed.data;
      const { grantId, scopes, clientName } = grant;
      const authorized = async () => {
        const current = await grants.resolveMcpGrant(token);
        return (
          current.status === 200 &&
          current.grantId === grantId &&
          current.userId === actor.userId &&
          current.scopes.includes(MCP_CHAT_SCOPE)
        );
      };

      if (request.method !== "POST") {
        c.header("Allow", "POST");
        return c.body(null, 405);
      }

      let response: Response | undefined;
      const refused = await limit(c, async () => {
        response = await dispatch(c.req.raw);
      });
      if (refused instanceof Response) return refused;
      return response ?? c.body(null, 500);

      async function dispatch(limited: Request): Promise<Response> {
        let body: unknown;
        try {
          body = await limited.json();
        } catch {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Parse error: Invalid JSON" },
            },
            { status: 400 },
          );
        }
        if (Array.isArray(body)) {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32600, message: "Batch requests are not supported" },
            },
            { status: 400 },
          );
        }
        const result = await handleMcpRequest(limited, body, () => {
          const server = new McpServer(
            { name: "tangow", version },
            {
              instructions: INSTRUCTIONS,
              extensions: scopes.includes(MCP_CONFIGURE_SCOPE) ? [skills] : [],
            },
          );
          registerTools({
            server,
            router,
            actor,
            memory: deps.memory,
            chat: { ...deps.chat, grantId, name: clientName?.trim() || "Agent", authorized },
            scopes,
            signal: limited.signal,
            guide,
          });
          return server;
        }).catch(() => new Response(null, { status: 500 }));
        if (result.status >= 500) getLogger().error("mcp request failed");
        if (result.status === 200 || result.status === 202) {
          void Promise.resolve()
            .then(() => grants.recordMcpUse(grantId))
            .catch(() => undefined);
        }
        return result;
      }
    },
  );
}

async function handleMcpRequest(request: Request, parsedBody: unknown, factory: () => McpServer) {
  if (!(await isLegacyRequest(request, parsedBody))) {
    return createMcpHandler(factory, { legacy: "reject", maxSubscriptions: 0 }).fetch(request, {
      parsedBody,
    });
  }

  const server = factory();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request, { parsedBody });
  } finally {
    await server.close().catch(() => undefined);
  }
}
