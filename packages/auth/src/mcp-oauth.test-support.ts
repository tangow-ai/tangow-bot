import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@tangow/db";
import { expect } from "vitest";
import type { Auth } from "./index.js";
import { createAuth, createMcpOAuthHandler } from "./index.js";

export const ORIGIN = "http://127.0.0.1:5173";
export const ISSUER = `${ORIGIN}/api/auth`;
export const RESOURCE = `${ORIGIN}/mcp`;
export const CALLBACK = "http://127.0.0.1:43111/callback";
export const SCOPE = "offline_access tangow:configure";
export const SECRET = "test-secret-test-secret-32chars!";
export const PASSWORD = "correct-horse-battery";

export const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");
export const queryOf = (location: string) => new URL(location).search.slice(1);
export const json = async (response: Response) => (await response.json()) as Record<string, any>;

type Handler = (request: Request) => Promise<Response>;

/** A browser or a client talking to the handler, with its own cookie jar. */
export class Agent {
  readonly cookies = new Map<string, string>();
  constructor(private readonly handler: Handler) {}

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

export interface Registered {
  clientId: string;
  clientSecret?: string;
}

export interface TestUser {
  email: string;
  userId: string;
  spaceId: string;
  agent: Agent;
}

export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: sha256(verifier) };
}

/** An auth instance and its OAuth handler on a database, plus the walks the tests share. */
export function createHarness(
  prisma: PrismaClient,
  policy: { enabled: string; allowlist: string } = { enabled: "true", allowlist: "" },
) {
  const auth: Auth = createAuth(prisma, {
    secret: SECRET,
    baseURL: ORIGIN,
    webOrigin: ORIGIN,
    signupsEnabled: policy.enabled,
    signupAllowlist: policy.allowlist,
  });
  const handler = createMcpOAuthHandler(auth, prisma, SECRET);
  const stamp = Date.now();
  let counter = 0;

  async function signUp(label: string): Promise<TestUser> {
    const email = `${label}-${stamp}-${counter++}@tangow.test`;
    const agent = new Agent(handler);
    const response = await agent.post("/api/auth/sign-up/email", {
      email,
      password: PASSWORD,
      name: label,
    });
    expect(response.status).toBe(200);
    const user = await prisma.user.update({
      where: { email },
      data: { emailVerified: true },
    });
    const member = await prisma.spaceMember.findFirstOrThrow({ where: { userId: user.id } });
    return { email, userId: user.id, spaceId: member.spaceId, agent };
  }

  /** A second space in the person's personal organization. */
  async function addSpace(user: TestUser, name: string): Promise<string> {
    const member = await prisma.spaceMember.findFirstOrThrow({ where: { userId: user.userId } });
    const id = `space-${randomBytes(6).toString("hex")}`;
    await prisma.space.create({
      data: { id, organizationId: member.organizationId, name, createdByUserId: user.userId },
    });
    await prisma.spaceMember.create({
      data: {
        id: `member-${id}`,
        spaceId: id,
        organizationId: member.organizationId,
        userId: user.userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    return id;
  }

  async function register(
    method: "none" | "client_secret_basic" | "client_secret_post" = "none",
  ): Promise<Registered> {
    const response = await new Agent(handler).post("/api/auth/oauth2/register", {
      client_name: "Local test client",
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
    expect(response.status).toBe(201);
    const body = await json(response);
    return { clientId: body.client_id, clientSecret: body.client_secret };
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

  /** Starts authorization and signs in. Returns the next page's absolute URL. */
  async function startAndSignIn(
    agent: Agent,
    client: Registered,
    email: string,
    challenge: string,
    overrides: Record<string, string | undefined> = {},
  ) {
    const start = await agent.request(
      `/api/auth/oauth2/authorize?${authorizeParams(client, challenge, overrides)}`,
    );
    expect(start.status).toBe(302);
    const location = start.headers.get("location")!;
    if (!location.startsWith(`${ORIGIN}/sign-in`)) return location;
    const signedIn = await agent.post(
      "/api/auth/sign-in/email",
      { email, password: PASSWORD, oauth_query: queryOf(location) },
      { accept: "application/json" },
    );
    expect(signedIn.status).toBe(200);
    return (await json(signedIn)).url as string;
  }

  const saveSpace = (agent: Agent, query: string, spaceId: string) =>
    agent.post("/api/auth/mcp/authorization/space", { spaceId, oauth_query: query });

  const continueFrom = (agent: Agent, query: string) =>
    agent.post(
      "/api/auth/oauth2/continue",
      { postLogin: true, oauth_query: query },
      { accept: "application/json" },
    );

  const consentStep = (agent: Agent, query: string) =>
    agent.request(
      `/api/auth/mcp/authorization?${new URLSearchParams({ step: "consent", oauth_query: query })}`,
    );

  const decide = (
    agent: Agent,
    query: string,
    spaceId: string,
    accept = true,
    scopes: unknown = ["tangow:configure"],
  ) =>
    agent.post(
      "/api/auth/oauth2/consent",
      { accept, spaceId, scopes, oauth_query: query },
      { accept: "application/json" },
    );

  /** Walks sign-in, the picker when shown, and consent. Returns the callback the browser reaches. */
  async function authorize(
    user: Pick<TestUser, "agent" | "email">,
    client: Registered,
    options: { spaceId?: string; challenge: string; scope?: string; allow?: string[] },
  ) {
    let location = await startAndSignIn(user.agent, client, user.email, options.challenge, {
      scope: options.scope ?? SCOPE,
    });
    if (location.startsWith(`${ORIGIN}/oauth/space`)) {
      const query = queryOf(location);
      expect((await saveSpace(user.agent, query, options.spaceId!)).status).toBe(200);
      const next = await continueFrom(user.agent, query);
      expect(next.status).toBe(200);
      location = (await json(next)).url;
    }
    expect(location.startsWith(`${ORIGIN}/oauth/consent`)).toBe(true);
    const query = queryOf(location);
    const shown = await consentStep(user.agent, query);
    expect(shown.status).toBe(200);
    const { space, scopes } = await json(shown);
    const decision = await decide(user.agent, query, space.id, true, options.allow ?? scopes);
    expect(decision.status).toBe(200);
    return new URL((await json(decision)).url);
  }

  function tokenRequest(
    client: Registered,
    fields: Record<string, string>,
    post = false,
    path = "/api/auth/oauth2/token",
  ) {
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    const form = new URLSearchParams(fields);
    if (client.clientSecret && !post) {
      headers.authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`;
    } else {
      form.set("client_id", client.clientId);
      if (client.clientSecret) form.set("client_secret", client.clientSecret);
    }
    return new Agent(handler).request(path, {
      method: "POST",
      headers,
      body: form.toString(),
    });
  }

  /** Authorizes and exchanges the code. */
  async function connect(
    user: TestUser,
    client: Registered,
    spaceId?: string,
    post = false,
    access: { scope?: string; allow?: string[] } = {},
  ) {
    const { verifier, challenge } = pkce();
    const callback = await authorize(user, client, { spaceId, challenge, ...access });
    const exchanged = await tokenRequest(
      client,
      {
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        code_verifier: verifier,
        redirect_uri: CALLBACK,
      },
      post,
    );
    expect(exchanged.status).toBe(200);
    return { callback, tokens: await json(exchanged) };
  }

  return {
    auth,
    handler,
    signUp,
    addSpace,
    register,
    authorizeParams,
    startAndSignIn,
    saveSpace,
    continueFrom,
    consentStep,
    decide,
    authorize,
    tokenRequest,
    connect,
  };
}
