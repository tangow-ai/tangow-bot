import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpGrants } from "./index.js";
import {
  Agent,
  CALLBACK,
  createHarness,
  ISSUER,
  json,
  ORIGIN,
  pkce,
  queryOf,
  RESOURCE,
  SCOPE,
} from "./mcp-oauth.test-support.js";

const EVERY_SCOPE = "offline_access tangow:memory tangow:chat tangow:configure";
const databaseUrl = process.env.DATABASE_URL;
const withDatabase = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

withDatabase("MCP OAuth authorization flow against PostgreSQL", () => {
  let prisma: PrismaClient;
  let pool: { end(): Promise<void> };
  let h: ReturnType<typeof createHarness>;
  const grants = () =>
    createMcpGrants(prisma, { authUrl: ORIGIN, signupsEnabled: "true", signupAllowlist: "" });

  beforeAll(() => {
    const created = createDb(databaseUrl!);
    prisma = created.prisma;
    pool = created.pool;
    h = createHarness(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await pool.end();
  });

  it("authorizes a public client, refreshes it, replays inside the reuse interval and admits only the chosen space", async () => {
    const user = await h.signUp("flow");
    const client = await h.register();
    const { callback, tokens } = await h.connect(user, client);

    expect(callback.searchParams.get("state")).toBe("state-1");
    expect(callback.searchParams.get("iss")).toBe(ISSUER);
    expect(tokens.scope.split(" ").sort()).toEqual(["offline_access", "tangow:configure"]);
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({
      status: 200,
      userId: user.userId,
      spaceId: user.spaceId,
      email: user.email,
    });

    const refresh = { grant_type: "refresh_token", refresh_token: tokens.refresh_token };
    const refreshed = await json(await h.tokenRequest(client, refresh));
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    const replay = await h.tokenRequest(client, refresh);
    expect(replay.status).toBe(200);
    expect((await json(replay)).access_token).toBe(refreshed.access_token);
    expect(await grants().resolveMcpGrant(refreshed.access_token)).toMatchObject({ status: 200 });
  });

  it.each(["client_secret_basic", "client_secret_post"] as const)(
    "authenticates a confidential %s client at the token endpoint",
    async (method) => {
      const user = await h.signUp("confidential");
      const client = await h.register(method);
      expect(client.clientSecret).toBeTruthy();
      const { tokens } = await h.connect(user, client, undefined, method === "client_secret_post");
      expect(tokens.access_token).toBeTruthy();
      const wrong = await h.tokenRequest(
        { ...client, clientSecret: "wrong-secret" },
        { grant_type: "refresh_token", refresh_token: tokens.refresh_token },
        method === "client_secret_post",
      );
      expect(await json(wrong)).toMatchObject({ error: "invalid_client" });
    },
  );

  it("registers each client separately and refuses unsupported authentication methods", async () => {
    const a = await h.register();
    const b = await h.register();
    expect(a.clientId).not.toBe(b.clientId);
    expect(a.clientSecret).toBeUndefined();
    const refused = await new Agent(h.handler).post("/api/auth/oauth2/register", {
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "private_key_jwt",
    });
    expect(refused.status).toBe(400);
    expect(await json(refused)).toEqual({ error: "invalid_client_metadata" });
  });

  it("reports the destination of the signed request independently of the client name", async () => {
    const user = await h.signUp("destination");
    const external = "https://other.example.test:8443/callback?state=ignored";
    const native = "test.example.agent:/callback";
    const alias = "x-safari-https://other.example.test/callback";
    const registration = await new Agent(h.handler).post("/api/auth/oauth2/register", {
      client_name: "Claude Code",
      redirect_uris: [CALLBACK, external, native, alias],
      token_endpoint_auth_method: "none",
      application_type: "native",
    });
    expect(registration.status).toBe(201);
    const client = { clientId: (await json(registration)).client_id };
    for (const [redirect_uri, destination] of [
      [external, { kind: "https", host: "other.example.test:8443" }],
      [CALLBACK, { kind: "loopback" }],
      [native, { kind: "scheme", scheme: "test.example.agent", host: "" }],
      [alias, { kind: "scheme", scheme: "x-safari-https", host: "other.example.test" }],
    ] as const) {
      const location = await h.startAndSignIn(user.agent, client, user.email, pkce().challenge, {
        redirect_uri,
      });
      const shown = await json(await h.consentStep(user.agent, queryOf(location)));
      expect.soft(shown.clientName).toBe("Claude Code");
      expect.soft(shown.destination).toEqual(destination);
    }
  });

  it("bounds stored registration metadata and rejects misleading names", async () => {
    const agent = new Agent(h.handler);
    const register = (fields: Record<string, unknown>) =>
      agent.post("/api/auth/oauth2/register", {
        redirect_uris: [CALLBACK],
        token_endpoint_auth_method: "none",
        ...fields,
      });
    const good = await register({ client_name: "A".repeat(80) });
    expect(good.status).toBe(201);
    const before = await prisma.oauthClient.count();
    for (const fields of [
      { client_name: "A".repeat(81) },
      { client_name: "Bot\nName" },
      { client_name: "Bot\u202eName" },
      { client_name: "Bot\u200bName" },
      { redirect_uris: Array.from({ length: 11 }, (_, i) => CALLBACK + i) },
      { redirect_uris: [CALLBACK + "a".repeat(2048)] },
      { software_id: "s".repeat(2049) },
      { contacts: Array(11).fill("bot@example.test") },
      { metadata: { description: "x".repeat(32 * 1024) } },
    ]) {
      const response = await register(fields);
      expect.soft(response.status).toBe(400);
    }
    expect(await prisma.oauthClient.count()).toBe(before);
  });

  it("prunes expired tokens and old unapproved registrations without invalidating active grants", async () => {
    const user = await h.signUp("cleanup");
    const unused = await h.register();
    const recent = await h.register();
    const active = await h.register();
    const expired = await h.register();
    const { tokens } = await h.connect(user, active);
    await h.connect(user, expired);
    const past = new Date(Date.now() - 31 * 86_400_000);
    await prisma.oauthClient.updateMany({
      where: { clientId: { in: [unused.clientId, active.clientId, expired.clientId] } },
      data: { createdAt: past },
    });
    const where = { clientId: expired.clientId };
    await prisma.oauthAccessToken.updateMany({ where, data: { expiresAt: past } });
    await prisma.oauthRefreshToken.updateMany({ where, data: { expiresAt: past } });
    await h.register();
    expect.soft(await prisma.oauthClient.count({ where: { clientId: unused.clientId } })).toBe(0);
    expect.soft(await prisma.oauthAccessToken.count({ where })).toBe(0);
    expect.soft(await prisma.oauthRefreshToken.count({ where })).toBe(0);
    expect(
      await prisma.oauthClient.count({
        where: { clientId: { in: [active.clientId, recent.clientId, expired.clientId] } },
      }),
    ).toBe(3);
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
    expect(
      (
        await h.tokenRequest(active, {
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
        })
      ).status,
    ).toBe(200);
  });

  it("withdraws an earlier token when the person approves less access", async () => {
    const user = await h.signUp("narrower");
    const client = await h.register();
    const wide = await h.connect(user, client, undefined, false, { scope: EVERY_SCOPE });
    expect(await grants().resolveMcpGrant(wide.tokens.access_token)).toMatchObject({ status: 200 });
    const narrow = await h.connect(user, client, undefined, false, {
      scope: EVERY_SCOPE,
      allow: ["tangow:memory"],
    });
    expect(await grants().resolveMcpGrant(wide.tokens.access_token)).toEqual({ status: 401 });
    expect(await grants().resolveMcpGrant(narrow.tokens.access_token)).toMatchObject({
      status: 200,
      scopes: ["tangow:memory"],
    });
  });

  it("refuses a foreign resource, unusable scopes and prompts other than consent", async () => {
    const client = await h.register();
    const { challenge } = pkce();
    const attempt = async (overrides: Record<string, string | undefined>) => {
      const response = await new Agent(h.handler).request(
        `/api/auth/oauth2/authorize?${h.authorizeParams(client, challenge, overrides)}`,
      );
      return { status: response.status, body: await json(response) };
    };
    expect(await attempt({ resource: `${ORIGIN}/other` })).toEqual({
      status: 400,
      body: { error: "invalid_target" },
    });
    // Nothing to allow, and a scope Tangow does not have.
    for (const scope of ["offline_access", `${SCOPE} openid`]) {
      expect(await attempt({ scope }), scope).toEqual({
        status: 400,
        body: { error: "invalid_scope" },
      });
    }
    expect(await attempt({ prompt: "login" })).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });
    // An omitted resource, scope and prompt take the defaults.
    const defaults = await new Agent(h.handler).request(
      `/api/auth/oauth2/authorize?${h.authorizeParams(client, challenge, {
        resource: undefined,
        scope: undefined,
        prompt: undefined,
      })}`,
    );
    expect(defaults.status).toBe(302);
    expect(defaults.headers.get("cache-control")).toBe("no-store");
    const signed = new URLSearchParams(queryOf(defaults.headers.get("location")!));
    expect(signed.get("resource")).toBe(RESOURCE);
    expect(signed.get("scope")).toBe(EVERY_SCOPE);
    expect(signed.get("prompt")).toBe("consent");
  });

  it("requires a trusted Origin on every browser POST and rejects the signed query elsewhere", async () => {
    const user = await h.signUp("origin");
    const client = await h.register();
    const { challenge } = pkce();
    const location = await h.startAndSignIn(user.agent, client, user.email, challenge);
    const query = queryOf(location);
    const bodies: [string, unknown][] = [
      ["/api/auth/mcp/authorization/space", { spaceId: user.spaceId, oauth_query: query }],
      ["/api/auth/oauth2/continue", { postLogin: true, oauth_query: query }],
      ["/api/auth/oauth2/consent", { accept: true, spaceId: user.spaceId, oauth_query: query }],
      ["/api/auth/sign-in/email", { email: user.email, password: "x", oauth_query: query }],
    ];
    for (const [path, body] of bodies) {
      for (const origin of [undefined, "", "http://evil.test"]) {
        const response = await user.agent.request(path, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(origin === undefined ? {} : { origin }),
          },
          body: JSON.stringify(body),
        });
        expect(response.status, `${path} with Origin ${origin}`).toBe(403);
      }
    }
    const elsewhere = await user.agent.post("/api/auth/sign-in/social", {
      provider: "github",
      oauth_query: query,
    });
    expect(elsewhere.status).toBe(400);
    expect(await json(elsewhere)).toEqual({ error: "invalid_request" });
    const mixed = await user.agent.request("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "content-type": "Application/JSON", origin: ORIGIN },
      body: JSON.stringify({ oauth_query: query }).replace("oauth_query", "oauth\\u005fquery"),
    });
    expect(await json(mixed)).toEqual({ error: "invalid_request" });
  });

  it("refuses a refresh that narrows scopes below offline_access and accepts one that keeps it", async () => {
    const user = await h.signUp("narrow");
    const client = await h.register();
    const { tokens } = await h.connect(user, client);
    const narrowed = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      scope: "tangow:configure",
    });
    expect(narrowed.status).toBe(400);
    expect(await json(narrowed)).toEqual({ error: "invalid_scope" });
    const kept = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      scope: SCOPE,
    });
    expect(kept.status).toBe(200);
    expect((await json(kept)).refresh_token).toBeTruthy();
  });

  it("answers an empty or untrusted Origin with 403 on every OAuth route and keeps cookies out of other loopback ports", async () => {
    const user = await h.signUp("helpers");
    await h.addSpace(user, "Private space");
    const client = await h.register();
    const location = await h.startAndSignIn(user.agent, client, user.email, pkce().challenge);
    const picker = `/api/auth/mcp/authorization?${new URLSearchParams({ step: "space", oauth_query: queryOf(location) })}`;
    for (const origin of ["", "http://evil.test", "http://127.0.0.1:9"]) {
      const response = await user.agent.request(picker, { headers: { origin } });
      expect(response.status, `picker with Origin ${JSON.stringify(origin)}`).toBe(403);
      expect(await response.text()).not.toContain("Private space");
    }
    expect((await user.agent.request(picker, { headers: { origin: ORIGIN } })).status).toBe(200);
    const withoutOrigin = await user.agent.request(picker);
    expect(withoutOrigin.status).toBe(200);

    const authorize = `/api/auth/oauth2/authorize?${h.authorizeParams(client, pkce().challenge)}`;
    const register = {
      method: "POST",
      headers: { "content-type": "application/json", origin: "" },
      body: JSON.stringify({ redirect_uris: [CALLBACK] }),
    };
    expect(
      (await new Agent(h.handler).request(authorize, { headers: { origin: "" } })).status,
    ).toBe(403);
    expect((await new Agent(h.handler).request("/api/auth/oauth2/register", register)).status).toBe(
      403,
    );
    const token = await new Agent(h.handler).request("/api/auth/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://evil.test" },
      body: "grant_type=refresh_token&refresh_token=x",
    });
    expect(token.status).toBe(403);
  });

  it("rejects an oauth_query smuggled into register, token and revoke", async () => {
    const client = await h.register();
    const anonymous = new Agent(h.handler);
    const registered = await anonymous.post("/api/auth/oauth2/register", {
      redirect_uris: [CALLBACK],
      oauth_query: "x",
    });
    expect(registered.status).toBe(400);
    expect(await json(registered)).toEqual({ error: "invalid_request" });
    for (const path of ["/api/auth/oauth2/token", "/api/auth/oauth2/revoke"]) {
      const response = await h.tokenRequest(client, { oauth_query: "x" }, false, path);
      expect(response.status, path).toBe(400);
      expect(await json(response)).toEqual({ error: "invalid_request" });
    }
  });

  it("shows the picker for several spaces and refuses a consent for a space that is no longer chosen", async () => {
    const user = await h.signUp("picker");
    const second = await h.addSpace(user, "Second");
    const client = await h.register();
    const { challenge } = pkce();
    const picker = await h.startAndSignIn(user.agent, client, user.email, challenge);
    expect(picker.startsWith(`${ORIGIN}/oauth/space`)).toBe(true);
    const query = queryOf(picker);

    const listed = await json(
      await user.agent.request(
        `/api/auth/mcp/authorization?${new URLSearchParams({ step: "space", oauth_query: query })}`,
      ),
    );
    expect(listed.selectedSpaceId).toBeNull();
    expect(listed.spaces.map((space: { id: string }) => space.id).sort()).toEqual(
      [user.spaceId, second].sort(),
    );
    // Continue without a choice, and a consent before the picker, are the wrong phase.
    expect((await h.continueFrom(user.agent, query)).status).toBe(409);
    expect((await h.consentStep(user.agent, query)).status).toBe(409);

    expect((await h.saveSpace(user.agent, query, user.spaceId)).status).toBe(200);
    const consent = queryOf((await json(await h.continueFrom(user.agent, query))).url);
    // Another tab picks a different space before this one answers.
    expect((await h.saveSpace(user.agent, query, second)).status).toBe(200);
    const stale = await h.decide(user.agent, consent, user.spaceId);
    expect(stale.status).toBe(409);
    expect(await prisma.oauthConsent.count({ where: { userId: user.userId } })).toBe(0);

    const current = await json(await h.consentStep(user.agent, consent));
    expect(current.space.id).toBe(second);
    expect((await h.decide(user.agent, consent, second)).status).toBe(200);
    expect(
      await prisma.oauthConsent.findMany({
        where: { userId: user.userId },
        select: { referenceId: true },
      }),
    ).toEqual([{ referenceId: second }]);
  });

  it("returns access_denied without recording a grant, and refuses an ineligible or missing space", async () => {
    const user = await h.signUp("deny");
    await h.addSpace(user, "Other");
    const client = await h.register();
    const { challenge } = pkce();
    const picker = await h.startAndSignIn(user.agent, client, user.email, challenge);
    const query = queryOf(picker);
    expect((await h.saveSpace(user.agent, query, "space-not-mine")).status).toBe(409);
    expect((await h.saveSpace(user.agent, query, user.spaceId)).status).toBe(200);
    const consent = queryOf((await json(await h.continueFrom(user.agent, query))).url);
    const denied = await json(await h.decide(user.agent, consent, user.spaceId, false));
    const target = new URL(denied.url);
    expect(target.searchParams.get("error")).toBe("access_denied");
    expect(target.searchParams.get("state")).toBe("state-1");
    expect(await prisma.oauthConsent.count({ where: { userId: user.userId } })).toBe(0);
  });

  it("chooses the only space on its own and reports no spaces to someone without one", async () => {
    const lonely = await h.signUp("lonely");
    const client = await h.register();
    const direct = await h.startAndSignIn(lonely.agent, client, lonely.email, pkce().challenge);
    expect(direct.startsWith(`${ORIGIN}/oauth/consent`)).toBe(true);
    const shown = await json(await h.consentStep(lonely.agent, queryOf(direct)));
    expect(shown.space.id).toBe(lonely.spaceId);
    expect(shown.clientName).toBe("Local test client");

    const stranded = await h.signUp("stranded");
    await prisma.spaceMember.deleteMany({ where: { userId: stranded.userId } });
    const picker = await h.startAndSignIn(stranded.agent, client, stranded.email, pkce().challenge);
    expect(picker.startsWith(`${ORIGIN}/oauth/space`)).toBe(true);
    const query = queryOf(picker);
    const listed = await json(
      await stranded.agent.request(
        `/api/auth/mcp/authorization?${new URLSearchParams({ step: "space", oauth_query: query })}`,
      ),
    );
    expect(listed).toEqual({ spaces: [], selectedSpaceId: null });
    expect((await h.continueFrom(stranded.agent, query)).status).toBe(409);
  });

  it("refuses a tampered signed query, a disabled client and a token request for another resource", async () => {
    const user = await h.signUp("refuse");
    const client = await h.register();
    const location = await h.startAndSignIn(user.agent, client, user.email, pkce().challenge);
    const query = queryOf(location);
    const tampered = query.replace("state-1", "state-2");
    const forged = await h.consentStep(user.agent, tampered);
    expect(forged.status).toBe(400);
    expect(await json(forged)).toEqual({ error: "invalid_signature" });

    await prisma.oauthClient.update({
      where: { clientId: client.clientId },
      data: { disabled: true },
    });
    expect((await h.consentStep(user.agent, query)).status).toBe(409);
    await prisma.oauthClient.update({
      where: { clientId: client.clientId },
      data: { disabled: false },
    });

    const wrongResource = await h.tokenRequest(client, {
      grant_type: "authorization_code",
      code: "x",
      code_verifier: "y",
      redirect_uri: CALLBACK,
      resource: `${ORIGIN}/other`,
    });
    expect(wrongResource.status).toBe(400);
    expect(await json(wrongResource)).toEqual({ error: "invalid_target" });
  });

  it("grants only what the person kept, and keeps it on refresh", async () => {
    const user = await h.signUp("levels");
    const client = await h.register();
    const { tokens } = await h.connect(user, client, undefined, false, {
      scope: EVERY_SCOPE,
      allow: ["tangow:memory"],
    });
    expect(tokens.scope).toBe("offline_access tangow:memory");
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({
      status: 200,
      scopes: ["tangow:memory"],
    });
    const refreshed = await json(
      await h.tokenRequest(client, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      }),
    );
    expect(await grants().resolveMcpGrant(refreshed.access_token)).toMatchObject({
      scopes: ["tangow:memory"],
    });
    const widened = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: refreshed.refresh_token,
      scope: EVERY_SCOPE,
    });
    expect(widened.status).toBe(400);
  });

  it("refuses a consent that allows nothing usable or more than was asked", async () => {
    const user = await h.signUp("consent");
    const client = await h.register();
    const location = await h.startAndSignIn(user.agent, client, user.email, pkce().challenge, {
      scope: "offline_access tangow:memory",
    });
    const query = queryOf(location);
    for (const scopes of [
      undefined,
      [],
      ["tangow:memory", "tangow:configure"],
      ["tangow:memory", "offline_access"],
    ]) {
      const refused = await h.decide(user.agent, query, user.spaceId, true, scopes ?? null);
      expect(refused.status, JSON.stringify(scopes)).toBe(400);
    }
    expect(await prisma.oauthConsent.count({ where: { userId: user.userId } })).toBe(0);
  });

  it("asks for a space only when the app configures one", async () => {
    const user = await h.signUp("memory");
    await h.addSpace(user, "Second");
    const client = await h.register();
    const start = (scope: string) =>
      h.startAndSignIn(user.agent, client, user.email, pkce().challenge, { scope });
    const memory = await start("offline_access tangow:memory");
    expect(memory.startsWith(`${ORIGIN}/oauth/consent`)).toBe(true);
    const shown = await json(await h.consentStep(user.agent, queryOf(memory)));
    expect(shown).toMatchObject({
      space: { id: user.spaceId },
      scopes: ["tangow:memory"],
    });
    const { tokens } = await h.connect(user, client, undefined, false, {
      scope: "offline_access tangow:chat",
    });
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({
      status: 200,
      spaceId: user.spaceId,
      scopes: ["tangow:chat"],
    });
    const configure = await start(EVERY_SCOPE);
    expect(configure.startsWith(`${ORIGIN}/oauth/space`)).toBe(true);
  });

  it("rejects a code that was already exchanged", async () => {
    const user = await h.signUp("replay");
    const client = await h.register();
    const { verifier, challenge } = pkce();
    const callback = await h.authorize(user, client, { challenge });
    const exchange = () =>
      h.tokenRequest(client, {
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        code_verifier: verifier,
        redirect_uri: CALLBACK,
      });
    expect((await exchange()).status).toBe(200);
    const again = await exchange();
    expect(again.status).toBe(400);
    expect(await json(again)).toMatchObject({ error: "invalid_grant" });
  });
});
