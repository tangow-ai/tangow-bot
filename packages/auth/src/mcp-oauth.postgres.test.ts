import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Auth } from "./index.js";
import {
  createAuth,
  createConnectedApps,
  createMcpGrants,
  createMcpOAuthHandler,
} from "./index.js";

const databaseUrl = process.env.DATABASE_URL;
const withDatabase = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

const ORIGIN = "http://127.0.0.1:5173";
const ISSUER = `${ORIGIN}/api/auth`;
const RESOURCE = `${ORIGIN}/mcp`;
const CALLBACK = "http://127.0.0.1:43111/callback";
const SCOPE = "offline_access tangow:configure";
const SECRET = "test-secret-test-secret-32chars!";

const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

/** A browser or a client talking to the handler, with its own cookie jar. */
class Agent {
  readonly cookies = new Map<string, string>();
  constructor(private readonly handler: (request: Request) => Promise<Response>) {}

  async request(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    const response = await this.handler(
      new Request(`${ORIGIN}${path}`, { ...init, headers, redirect: "manual" }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const [name, ...value] = pair!.split("=");
      this.cookies.set(name!, value.join("="));
    }
    return response;
  }

  post(path: string, body: unknown, headers: Record<string, string> = {}) {
    return this.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    });
  }
}

interface Registered {
  clientId: string;
  clientSecret?: string;
}

withDatabase("MCP OAuth against PostgreSQL", () => {
  let prisma: PrismaClient;
  let pool: { end(): Promise<void> };
  let auth: Auth;
  let handler: (request: Request) => Promise<Response>;
  const stamp = Date.now();
  const password = "correct-horse-battery";
  let counter = 0;

  function boot(
    signup: { enabled: string; allowlist: string } = { enabled: "true", allowlist: "" },
  ) {
    auth = createAuth(prisma, {
      secret: SECRET,
      baseURL: ORIGIN,
      webOrigin: ORIGIN,
      signupsEnabled: signup.enabled,
      signupAllowlist: signup.allowlist,
    });
    handler = createMcpOAuthHandler(auth, prisma, SECRET);
  }

  beforeAll(() => {
    const created = createDb(databaseUrl!);
    prisma = created.prisma;
    pool = created.pool;
    boot();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await pool.end();
  });

  const grants = () =>
    createMcpGrants(prisma, { authUrl: ORIGIN, signupsEnabled: "true", signupAllowlist: "" });

  async function signUp(label: string) {
    const email = `${label}-${stamp}-${counter++}@tangow.test`;
    const agent = new Agent(handler);
    const response = await agent.post("/api/auth/sign-up/email", {
      email,
      password,
      name: label,
    });
    expect(response.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    return { email, userId: user.id, agent };
  }

  async function register(
    method: "none" | "client_secret_basic" | "client_secret_post" = "none",
    redirectUri = CALLBACK,
  ): Promise<Registered> {
    const response = await new Agent(handler).post(
      "/api/auth/oauth2/register",
      {
        client_name: "Local test client",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: method,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
      { origin: "http://elsewhere.test" },
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { client_id: string; client_secret?: string };
    return { clientId: body.client_id, clientSecret: body.client_secret };
  }

  function pkce() {
    const verifier = randomBytes(32).toString("base64url");
    return { verifier, challenge: sha256(verifier) };
  }

  function authorizeParams(
    client: Registered,
    challenge: string,
    overrides: Record<string, string | undefined> = {},
  ) {
    const params = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: CALLBACK,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "state-1",
      scope: SCOPE,
      resource: RESOURCE,
      prompt: "consent",
    });
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) params.delete(key);
      else params.set(key, value);
    }
    return params;
  }

  const queryOf = (location: string) => new URL(location).search.slice(1);
  const json = async (response: Response) => (await response.json()) as Record<string, any>;

  /** Walks sign-in, optional picker and consent. Returns the callback URL the browser reaches. */
  async function authorize(
    agent: Agent,
    client: Registered,
    options: {
      email?: string;
      spaceId?: string;
      accept?: boolean;
      params?: Record<string, string | undefined>;
      challenge: string;
    },
  ) {
    const start = await agent.request(
      `/api/auth/oauth2/authorize?${authorizeParams(client, options.challenge, options.params)}`,
    );
    expect(start.status).toBe(302);
    let location = start.headers.get("location")!;
    if (location.startsWith(`${ORIGIN}/sign-in`)) {
      const signedIn = await agent.post(
        "/api/auth/sign-in/email",
        { email: options.email, password, oauth_query: queryOf(location) },
        { accept: "application/json" },
      );
      expect(signedIn.status).toBe(200);
      location = (await json(signedIn)).url;
    }
    if (location.startsWith(`${ORIGIN}/oauth/space`)) {
      const query = queryOf(location);
      expect(options.spaceId).toBeDefined();
      const saved = await agent.post("/api/auth/mcp/authorization/space", {
        spaceId: options.spaceId,
        oauth_query: query,
      });
      expect(saved.status).toBe(200);
      const next = await agent.post(
        "/api/auth/oauth2/continue",
        { postLogin: true, oauth_query: query },
        { accept: "application/json" },
      );
      expect(next.status).toBe(200);
      location = (await json(next)).url;
    }
    expect(location.startsWith(`${ORIGIN}/oauth/consent`)).toBe(true);
    const query = queryOf(location);
    const shown = await agent.request(
      `/api/auth/mcp/authorization?step=consent&${new URLSearchParams({ oauth_query: query })}`,
    );
    expect(shown.status).toBe(200);
    const { space } = await json(shown);
    const decision = await agent.post(
      "/api/auth/oauth2/consent",
      { accept: options.accept ?? true, spaceId: space.id, oauth_query: query },
      { accept: "application/json" },
    );
    expect(decision.status).toBe(200);
    return new URL((await json(decision)).url);
  }

  function tokenRequest(client: Registered, fields: Record<string, string>) {
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
    };
    const form = new URLSearchParams(fields);
    if (client.clientSecret) {
      headers.authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`;
    } else {
      form.set("client_id", client.clientId);
    }
    return new Agent(handler).request("/api/auth/oauth2/token", {
      method: "POST",
      headers,
      body: form.toString(),
    });
  }

  async function connect(
    user: { email: string; agent: Agent },
    client: Registered,
    spaceId?: string,
  ) {
    const { verifier, challenge } = pkce();
    const callback = await authorize(user.agent, client, {
      email: user.email,
      spaceId,
      challenge,
    });
    const code = callback.searchParams.get("code")!;
    const exchanged = await tokenRequest(client, {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: CALLBACK,
    });
    expect(exchanged.status).toBe(200);
    return { callback, tokens: await json(exchanged) };
  }

  it("authorizes a public client end to end, refreshes it and admits only the chosen space", async () => {
    const user = await signUp("flow");
    const client = await register();
    const { callback, tokens } = await connect(user, client);

    expect(callback.searchParams.get("state")).toBe("state-1");
    expect(callback.searchParams.get("iss")).toBe(ISSUER);
    expect(tokens.scope.split(" ").sort()).toEqual(["offline_access", "tangow:configure"]);
    expect(tokens.refresh_token).toBeTruthy();
    const member = await prisma.spaceMember.findFirstOrThrow({ where: { userId: user.userId } });

    const mcpGrants = grants();
    const resolved = await mcpGrants.resolveMcpGrant(tokens.access_token);
    expect(resolved).toMatchObject({
      status: 200,
      userId: user.userId,
      spaceId: member.spaceId,
      email: user.email,
    });

    const refreshed = await tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    const next = await json(refreshed);
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    const again = await tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect(again.status).toBe(200);
    expect((await json(again)).access_token).toBe(next.access_token);
    expect(await mcpGrants.resolveMcpGrant(next.access_token)).toMatchObject({ status: 200 });
  });
});
