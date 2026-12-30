import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExternalAgents, createMcpGrants, digest } from "./index.js";
import { createHarness, json, ORIGIN, PASSWORD, RESOURCE } from "./mcp-oauth.test-support.js";

const databaseUrl = process.env.DATABASE_URL;
const withDatabase = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

withDatabase("MCP grants against PostgreSQL", () => {
  let prisma: PrismaClient;
  let pool: { end(): Promise<void> };
  let h: ReturnType<typeof createHarness>;
  const config = { authUrl: ORIGIN, signupsEnabled: "true", signupAllowlist: "" };
  const grants = () => createMcpGrants(prisma, config);
  const apps = () => createExternalAgents(prisma, config);

  beforeAll(async () => {
    const created = createDb(databaseUrl!);
    prisma = created.prisma;
    pool = created.pool;
    h = createHarness(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await pool.end();
  });

  /** The policy row wins once initialized, and sign-ups elsewhere in this file need it open. */
  const setAllowlist = (signupAllowlist: string) =>
    prisma.deploymentSettings.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        signupsEnabled: true,
        signupAllowlist,
        signupPolicyInitialized: true,
      },
      update: { signupsEnabled: true, signupAllowlist, signupPolicyInitialized: true },
    });

  const consentOf = (userId: string, referenceId: string) =>
    prisma.oauthConsent.findFirstOrThrow({ where: { userId, referenceId } });

  it("revokes one grant at once and leaves a sibling grant working", async () => {
    const user = await h.signUp("revoke");
    const second = await h.addSpace(user, "Second");
    const client = await h.register();
    const first = await h.connect(user, client, user.spaceId);
    const sibling = await h.connect(user, client, second);
    expect(await grants().resolveMcpGrant(first.tokens.access_token)).toMatchObject({
      status: 200,
      spaceId: user.spaceId,
    });
    expect(await grants().resolveMcpGrant(sibling.tokens.access_token)).toMatchObject({
      status: 200,
      spaceId: second,
    });
    expect(await apps().list(user.userId)).toHaveLength(2);

    const grant = await consentOf(user.userId, user.spaceId);
    expect(await apps().revoke(user.userId, grant.id)).toEqual({ ok: true });

    expect(await grants().resolveMcpGrant(first.tokens.access_token)).toEqual({ status: 401 });
    const refresh = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: first.tokens.refresh_token,
    });
    expect(await json(refresh)).toMatchObject({ error: "invalid_grant" });
    expect(await grants().resolveMcpGrant(sibling.tokens.access_token)).toMatchObject({
      status: 200,
    });
    expect((await apps().list(user.userId)).map((app) => app.spaceId)).toEqual([second]);
  });

  it("ignores a revoke for a missing or foreign grant", async () => {
    const owner = await h.signUp("owner");
    const stranger = await h.signUp("stranger");
    const client = await h.register();
    const { tokens } = await h.connect(owner, client);
    const grant = await consentOf(owner.userId, owner.spaceId);
    expect(await apps().list(stranger.userId)).toEqual([]);
    expect(await apps().list(owner.userId)).toMatchObject([
      { id: grant.id, createdAt: grant.createdAt.toISOString() },
    ]);
    expect(await apps().revoke(stranger.userId, grant.id)).toEqual({ ok: true });
    expect(await apps().revoke(stranger.userId, "missing")).toEqual({ ok: true });
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
  });

  it("disconnects every agent of the person when a password change signs out other devices", async () => {
    const user = await h.signUp("change");
    const other = await h.signUp("change-other");
    const second = await h.addSpace(user, "Second");
    const client = await h.register();
    const mine = [
      await h.connect(user, client, user.spaceId),
      await h.connect(user, client, second),
    ];
    const theirs = await h.connect(other, client);
    const statuses = () =>
      Promise.all(
        [...mine, theirs].map(
          async ({ tokens }) => (await grants().resolveMcpGrant(tokens.access_token)).status,
        ),
      );
    const change = (currentPassword: string, revokeOtherSessions: boolean) =>
      user.agent.post("/api/auth/change-password", {
        currentPassword,
        newPassword: PASSWORD,
        revokeOtherSessions,
      });

    expect((await change("wrong-password", true)).status).toBe(400);
    expect(await statuses()).toEqual([200, 200, 200]);
    expect((await change(PASSWORD, false)).status).toBe(200);
    expect(await statuses()).toEqual([200, 200, 200]);
    expect((await change(PASSWORD, true)).status).toBe(200);
    expect(await statuses()).toEqual([401, 401, 200]);
    const refresh = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: mine[0]!.tokens.refresh_token,
    });
    expect(await json(refresh)).toMatchObject({ error: "invalid_grant" });
  });

  it("disconnects every agent when the password is reset, not when the link is refused", async () => {
    const user = await h.signUp("reset");
    const client = await h.register();
    const { tokens } = await h.connect(user, client);
    const token = `reset-${user.userId}`;
    await prisma.verification.create({
      data: {
        id: token,
        identifier: `reset-password:${token}`,
        value: user.userId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const reset = (link: string) =>
      user.agent.post("/api/auth/reset-password", { token: link, newPassword: PASSWORD });

    // An ordinary sign-in also returns a token and must not cut anything.
    const signedIn = await user.agent.post("/api/auth/sign-in/email", {
      email: user.email,
      password: PASSWORD,
    });
    expect(signedIn.status).toBe(200);
    expect((await reset("unknown")).status).toBe(400);
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
    expect((await reset(token)).status).toBe(200);
    expect(await grants().resolveMcpGrant(tokens.access_token)).toEqual({ status: 401 });
    // Signing out devices already revokes access tokens. The refresh token would restore access.
    const refresh = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect(await json(refresh)).toMatchObject({ error: "invalid_grant" });
  });

  it("excludes older credentials once the grant is approved again in a later second", async () => {
    const user = await h.signUp("reapprove");
    const client = await h.register();
    const old = await h.connect(user, client);
    await apps().revoke(user.userId, (await consentOf(user.userId, user.spaceId)).id);
    await sleep(1_100);
    const fresh = await h.connect(user, client);

    expect(await grants().resolveMcpGrant(old.tokens.access_token)).toEqual({ status: 401 });
    expect(await grants().resolveMcpGrant(fresh.tokens.access_token)).toMatchObject({
      status: 200,
    });
    const stale = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: old.tokens.refresh_token,
    });
    expect(await json(stale)).toMatchObject({ error: "invalid_grant" });
  });

  it("drops the grant with the membership, and refuses a space being deleted", async () => {
    const user = await h.signUp("membership");
    const second = await h.addSpace(user, "Leaving");
    const client = await h.register();
    const staying = await h.connect(user, client, user.spaceId);
    const leaving = await h.connect(user, client, second);

    await prisma.space.update({ where: { id: second }, data: { deletingAt: new Date() } });
    expect(await grants().resolveMcpGrant(leaving.tokens.access_token)).toEqual({ status: 401 });
    expect((await apps().list(user.userId)).map((app) => app.spaceId)).toEqual([user.spaceId]);

    await prisma.spaceMember.deleteMany({ where: { userId: user.userId, spaceId: second } });
    expect(await prisma.oauthConsent.count({ where: { userId: user.userId } })).toBe(1);
    expect(await grants().resolveMcpGrant(staying.tokens.access_token)).toMatchObject({
      status: 200,
    });
  });

  it("requires a verified email under an allowlist, at issuance and at every lookup", async () => {
    const user = await h.signUp("verified");
    const client = await h.register();
    const { tokens } = await h.connect(user, client);
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
    await prisma.user.update({ where: { id: user.userId }, data: { emailVerified: false } });
    // Unverified is fine while sign-up is open, and refused once an allowlist is in force.
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
    await setAllowlist("@tangow.test");
    try {
      expect(await grants().resolveMcpGrant(tokens.access_token)).toEqual({ status: 401 });
      expect(await apps().list(user.userId)).toEqual([]);
      const refused = await h.tokenRequest(client, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      });
      expect(await json(refused)).toMatchObject({ error: "invalid_grant" });
      await prisma.user.update({ where: { id: user.userId }, data: { emailVerified: true } });
      expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({ status: 200 });
      expect(await apps().list(user.userId)).toHaveLength(1);
      const allowed = await h.tokenRequest(client, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      });
      expect(allowed.status).toBe(200);
    } finally {
      await setAllowlist("");
    }
  });

  it("rejects expired, revoked, sender-bound and scope-less tokens and a disabled client", async () => {
    const user = await h.signUp("tokens");
    const client = await h.register();
    const { tokens } = await h.connect(user, client);
    const where = { token: digest(tokens.access_token) };
    const original = await prisma.oauthAccessToken.findUniqueOrThrow({ where });
    const check = async (data: Parameters<typeof prisma.oauthAccessToken.update>[0]["data"]) => {
      await prisma.oauthAccessToken.update({ where, data });
      const result = await grants().resolveMcpGrant(tokens.access_token);
      await prisma.oauthAccessToken.update({
        where,
        data: {
          expiresAt: original.expiresAt,
          revoked: null,
          scopes: original.scopes,
          resources: original.resources,
        },
      });
      return result;
    };
    expect(await check({ expiresAt: new Date(Date.now() - 1_000) })).toEqual({ status: 401 });
    expect(await check({ revoked: new Date() })).toEqual({ status: 401 });
    expect(await check({ resources: [`${ORIGIN}/other`] })).toEqual({ status: 401 });
    expect(await check({ scopes: ["offline_access"] })).toEqual({ status: 403 });

    await prisma.oauthClient.update({
      where: { clientId: client.clientId },
      data: { disabled: true },
    });
    expect(await grants().resolveMcpGrant(tokens.access_token)).toEqual({ status: 401 });
    await prisma.oauthClient.update({
      where: { clientId: client.clientId },
      data: { disabled: false },
    });
    expect(await grants().resolveMcpGrant("not-a-token")).toEqual({ status: 401 });
    expect(await grants().resolveMcpGrant(tokens.access_token)).toMatchObject({
      status: 200,
      email: user.email,
      isDeploymentOwner: expect.any(Boolean),
    });
    await prisma.oauthAccessToken.update({ where, data: { confirmation: { jkt: "bound" } } });
    expect(await grants().resolveMcpGrant(tokens.access_token)).toEqual({ status: 401 });
  });

  it("answers 503 when storage fails", async () => {
    const broken = createMcpGrants(
      {
        oauthAccessToken: {
          findUnique: () => Promise.reject(new Error("storage unavailable")),
        },
      } as unknown as PrismaClient,
      config,
    );
    expect(await broken.resolveMcpGrant("anything")).toEqual({ status: 503 });
  });

  it("records use monotonically and lists grants most recently used first, hiding revoked apps", async () => {
    const user = await h.signUp("listing");
    const [a, b, c] = [await h.register(), await h.register(), await h.register()];
    const connected = [
      await h.connect(user, a),
      await h.connect(user, b),
      await h.connect(user, c),
    ];
    const ids = await Promise.all(
      [a, b, c].map(async (client) => {
        const row = await prisma.oauthConsent.findFirstOrThrow({
          where: { userId: user.userId, clientId: client.clientId },
        });
        return row.id;
      }),
    );
    const mcp = grants();
    await mcp.recordMcpUse(ids[1]!);
    await sleep(1_100);
    await mcp.recordMcpUse(ids[2]!);

    const listed = await apps().list(user.userId);
    expect(listed.map((app) => app.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect(listed[2]!.lastUsedAt).toBeNull();
    expect(listed[0]).toMatchObject({
      clientName: "Local test client",
      spaceId: user.spaceId,
      spaceName: expect.any(String),
      scopes: ["tangow:configure"],
    });

    const before = (await prisma.oauthConsent.findUniqueOrThrow({ where: { id: ids[2]! } }))
      .lastUsedAt!;
    await prisma.oauthConsent.update({
      where: { id: ids[2]! },
      data: { lastUsedAt: new Date(before.getTime() + 60_000) },
    });
    await mcp.recordMcpUse(ids[2]!);
    expect(
      (await prisma.oauthConsent.findUniqueOrThrow({ where: { id: ids[2]! } })).lastUsedAt,
    ).toEqual(new Date(before.getTime() + 60_000));
    await expect(mcp.recordMcpUse("missing")).resolves.toBeUndefined();

    // A registration whose tokens were revoked is hidden even though the grant row stays.
    const response = await h.handler(
      new Request(`${ORIGIN}/api/auth/oauth2/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: connected[2]!.tokens.refresh_token,
          token_type_hint: "refresh_token",
          client_id: c.clientId,
        }).toString(),
      }),
    );
    expect(response.status).toBe(200);
    expect((await apps().list(user.userId)).map((app) => app.id)).toEqual([ids[1], ids[0]]);
    expect(await prisma.oauthConsent.count({ where: { id: ids[2]! } })).toBe(1);
    expect(RESOURCE).toBe(`${ORIGIN}/mcp`);
  });

  it("ends session access on sign-out but keeps the grant usable offline", async () => {
    const user = await h.signUp("signout");
    const client = await h.register();
    const { tokens } = await h.connect(user, client);
    const grant = await consentOf(user.userId, user.spaceId);
    const mcp = grants();
    expect(await mcp.resolveMcpGrant(tokens.access_token)).toMatchObject({ grantId: grant.id });

    const signedOut = await user.agent.post("/api/auth/sign-out", {});
    expect(signedOut.status).toBe(200);
    expect(await mcp.resolveMcpGrant(tokens.access_token)).toEqual({ status: 401 });
    expect(await apps().list(user.userId)).toMatchObject([{ id: grant.id }]);

    const refreshed = await h.tokenRequest(client, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    expect(refreshed.status).toBe(200);
    expect(await mcp.resolveMcpGrant((await json(refreshed)).access_token)).toMatchObject({
      status: 200,
      grantId: grant.id,
      spaceId: user.spaceId,
    });
  });

  it("forgets a picked space with its session", async () => {
    const user = await h.signUp("selection");
    await h.addSpace(user, "Another");
    const client = await h.register();
    const location = await h.startAndSignIn(user.agent, client, user.email, "x".repeat(43));
    expect(location.startsWith(`${ORIGIN}/oauth/space`)).toBe(true);
    const query = new URL(location).search.slice(1);
    expect((await h.saveSpace(user.agent, query, user.spaceId)).status).toBe(200);
    const sessions = await prisma.session.findMany({ where: { userId: user.userId } });
    expect(await prisma.mcpOAuthSelection.count({ where: { sessionId: sessions[0]!.id } })).toBe(1);
    await prisma.session.deleteMany({ where: { userId: user.userId } });
    expect(await prisma.mcpOAuthSelection.count({ where: { sessionId: sessions[0]!.id } })).toBe(0);
  });
});
