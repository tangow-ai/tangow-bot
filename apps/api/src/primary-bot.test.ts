import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@tangow/contracts";
import { bootstrapUserSpace, createBotMessageInTransaction } from "@tangow/db";
import type { PgliteDatabase } from "@tangow/db/pglite.test-support";
import { openPgliteDatabase } from "@tangow/db/pglite.test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

let database: PgliteDatabase;
let handler: RPCHandler<never>;
let people = 0;

beforeAll(async () => {
  database = await openPgliteDatabase();
  const deps = {
    prisma: database.prisma,
    env: {
      agentRuntime: "worker",
      defaultProvider: "openrouter",
      defaultModel: "test-model",
      webOrigin: "http://127.0.0.1:5173",
      screenProxySecret: "fake-test-secret",
      sandboxProvider: "fake",
    },
    dataDir: "/tmp/tangow-primary-bot-test",
  } as unknown as RouterDeps;
  handler = new RPCHandler(createRouter(deps)) as RPCHandler<never>;
}, 60_000);

afterAll(() => database.close());

async function person(): Promise<Actor> {
  const id = `primary-${++people}`;
  const email = `${id}@tangow.test`;
  await database.prisma.user.create({ data: { id, name: id, email } });
  const { spaceId } = await bootstrapUserSpace(
    database.prisma,
    { id },
    {
      signupsEnabled: "true",
      signupAllowlist: undefined,
    },
  );
  return { userId: id, spaceId, email, isDeploymentOwner: false };
}

async function call(actor: Actor, path: string, body: unknown) {
  const { response } = await handler.handle(
    new Request(`http://127.0.0.1/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: body }),
    }),
    { prefix: "/rpc", context: { actor } },
  );
  return { status: response?.status, body: (await response?.json())?.json };
}

describe("the primary bot", () => {
  it("is made on the first load and asks for onboarding until its thread has started", async () => {
    const ana = await person();

    const first = await call(ana, "me", null);
    expect(first.body).toMatchObject({ needsOnboarding: true, primaryBotId: expect.any(String) });
    const chief = await database.prisma.bot.findUniqueOrThrow({
      where: { id: first.body.primaryBotId },
      include: { thread: true },
    });
    expect(chief).toMatchObject({ name: "Chief", spaceId: ana.spaceId });

    await database.prisma.$transaction((tx) =>
      createBotMessageInTransaction(tx, {
        threadId: chief.thread!.id,
        botId: chief.id,
        blocks: [{ kind: "text", text: "Hi" }],
      }),
    );
    expect((await call(ana, "me", null)).body).toMatchObject({
      needsOnboarding: false,
      primaryBotId: chief.id,
    });
  }, 30_000);

  it("cannot be archived or deleted until another bot takes its place", async () => {
    const ana = await person();
    const { body: me } = await call(ana, "me", null);
    const { body: other } = await call(ana, "bots/create", {
      name: "Other",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: true,
    });

    for (const path of ["bots/archive", "bots/remove"]) {
      const refused = await call(ana, path, { botId: me.primaryBotId, deleteMemories: false });
      expect(refused.status).toBe(409);
    }
    expect((await call(ana, "bots/setPrimary", { botId: other.id })).status).toBe(200);
    expect((await call(ana, "me", null)).body.primaryBotId).toBe(other.id);
  }, 30_000);
});
