import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@tangow/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

vi.mock("../../../packages/db/src/sessions.js", async () =>
  (await import("@tangow/db/sessions.test-support")).stubbedDbSessions(),
);

const actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@tangow.test",
  isDeploymentOwner: false,
} satisfies Actor;

function setup() {
  const externalAgents = {
    list: vi.fn().mockResolvedValue([
      {
        id: "grant-1",
        clientName: null,
        spaceId: "space-1",
        spaceName: "General",
        createdAt: "2026-11-01T10:00:00.000Z",
        lastUsedAt: "2026-12-01T10:00:00.000Z",
        scopes: ["tangow:memory"],
      },
    ]),
    revoke: vi.fn().mockResolvedValue({ ok: true }),
  };
  const handler = new RPCHandler(createRouter({ externalAgents } as unknown as RouterDeps));
  const call = async (path: string, body: unknown, as: Actor | null) => {
    const { response } = await handler.handle(
      new Request(`http://127.0.0.1/rpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: body }),
      }),
      { prefix: "/rpc", context: { actor: as } },
    );
    return response!;
  };
  return { externalAgents, call };
}

describe("oauthGrants", () => {
  it("lists and revokes for the signed-in person, whatever space is active", async () => {
    const { externalAgents, call } = setup();

    const listed = await call("oauthGrants/list", undefined, actor);
    expect(listed.status).toBe(200);
    expect(externalAgents.list).toHaveBeenCalledWith("user-1");
    await expect(listed.json()).resolves.toEqual({
      json: [
        expect.objectContaining({
          id: "grant-1",
          clientName: null,
          createdAt: "2026-11-01T10:00:00.000Z",
        }),
      ],
    });

    const revoked = await call("oauthGrants/revoke", { grantId: "grant-1" }, actor);
    expect(revoked.status).toBe(200);
    expect(externalAgents.revoke).toHaveBeenCalledWith("user-1", "grant-1");
  });

  it("refuses a caller without a session", async () => {
    const { externalAgents, call } = setup();
    expect((await call("oauthGrants/list", undefined, null)).status).toBe(401);
    expect((await call("oauthGrants/revoke", { grantId: "grant-1" }, null)).status).toBe(401);
    expect(externalAgents.list).not.toHaveBeenCalled();
    expect(externalAgents.revoke).not.toHaveBeenCalled();
  });
});
