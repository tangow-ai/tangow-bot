import { RPCHandler } from "@orpc/server/fetch";
import { PostgresSessionLog } from "@tangow/adapters";
import type { Actor } from "@tangow/contracts";
import {
  bootstrapUserSpace,
  createGroupRepos,
  createRepos,
  createSpaceForMember,
} from "@tangow/db";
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
    sessionLog: new PostgresSessionLog(database.prisma),
    env: {
      agentRuntime: "worker",
      sandboxProvider: "fake",
      defaultProvider: "fake",
      defaultModel: "fake-model",
    },
    jobs: { enqueue: async () => undefined },
    dataDir: "/tmp/tangow-bootstrap-channel-test",
  } as unknown as RouterDeps;
  handler = new RPCHandler(createRouter(deps)) as RPCHandler<never>;
}, 60_000);

afterAll(() => database.close());

async function person() {
  const { prisma } = database;
  const id = `bootstrap-channel-${++people}`;
  await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
  const signups = { signupsEnabled: "true", signupAllowlist: undefined };
  const { spaceId } = await bootstrapUserSpace(prisma, { id }, signups);
  const actor: Actor = {
    userId: id,
    spaceId,
    email: `${id}@tangow.test`,
    isDeploymentOwner: false,
  };
  const repos = createRepos(prisma);
  const bot = await repos.createBot(actor, {
    name: "Chief",
    title: "",
    description: "",
    instructions: "",
  });
  const channel = await createGroupRepos(prisma).createGroup(actor, {
    name: "Plans",
    botIds: [bot.id],
  });
  return { actor, bot, channel };
}

async function bootstrap(actor: Actor, input: { groupId?: string }) {
  const { response } = await handler.handle(
    new Request("http://127.0.0.1/rpc/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: input }),
    }),
    { prefix: "/rpc", context: { actor } },
  );
  expect(response?.status).toBe(200);
  return (await response?.json())?.json as {
    thread: { groupId?: string | null; botId?: string | null } | null;
    routines: unknown[];
  };
}

describe("bootstrap opened on a channel", () => {
  it("brings the channel's thread, without routines", async () => {
    const ana = await person();
    const result = await bootstrap(ana.actor, { groupId: ana.channel.id });
    expect(result.thread?.groupId).toBe(ana.channel.id);
    expect(result.routines).toEqual([]);
  });

  it("never brings a channel of another space of the same person", async () => {
    const ana = await person();
    const side = await createSpaceForMember(database.prisma, {
      currentSpaceId: ana.actor.spaceId,
      userId: ana.actor.userId,
      name: "Side",
    });
    const sideActor = { ...ana.actor, spaceId: side.id };
    const sideBot = await createRepos(database.prisma).createBot(sideActor, {
      name: "Helper",
      title: "",
      description: "",
      instructions: "",
    });
    const sideChannel = await createGroupRepos(database.prisma).createGroup(sideActor, {
      name: "Elsewhere",
      botIds: [sideBot.id],
    });

    const result = await bootstrap(ana.actor, { groupId: sideChannel.id });
    expect(result.thread?.groupId ?? null).toBeNull();
    expect(result.thread?.botId).toBe(ana.bot.id);
  });

  it("never brings another person's channel", async () => {
    const ana = await person();
    const bob = await person();
    const result = await bootstrap(ana.actor, { groupId: bob.channel.id });
    expect(result.thread?.groupId ?? null).toBeNull();
    expect(result.thread?.botId).toBe(ana.bot.id);
  });
});
