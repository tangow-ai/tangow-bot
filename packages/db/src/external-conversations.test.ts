import type { Actor } from "@tangow/contracts";
import { Query } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
import type { PrismaClient } from "./client.js";
import { createExternalConversationRepos } from "./external-conversations.js";
import type { PgliteDatabase } from "./pglite.test-support.js";
import { openPgliteDatabase } from "./pglite.test-support.js";
import { IsolationError } from "./scope.js";
import { createSpaceForMember } from "./spaces.js";

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "owner@example.com",
  isDeploymentOwner: true,
};

describe("createExternalConversationRepos", () => {
  it("returns no rows for an empty space list", async () => {
    const repos = createExternalConversationRepos({
      externalConversation: { findMany: vi.fn() },
    } as never);
    await expect(repos.listForSpaces(actor, [])).resolves.toEqual([]);
  });

  it("updates policy only inside the actor boundary", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const repos = createExternalConversationRepos({
      externalConversation: { updateMany },
    } as never);
    const policy = {
      teamChatAmbientEnabled: false,
      teamChatRules: null,
      automatedSenderPolicies: {},
    };
    await expect(repos.updatePolicy(actor, "ext-1", policy)).resolves.toEqual(policy);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "ext-1", spaceId: "space-1", userId: "user-1" },
      data: policy,
    });
  });

  it("throws IsolationError when the policy row is missing", async () => {
    const repos = createExternalConversationRepos({
      externalConversation: { updateMany: vi.fn(async () => ({ count: 0 })) },
    } as never);
    await expect(
      repos.updatePolicy(actor, "missing", {
        teamChatAmbientEnabled: null,
        teamChatRules: null,
        automatedSenderPolicies: {},
      }),
    ).rejects.toBeInstanceOf(IsolationError);
  });
});

describe("listForSpaces", () => {
  let database: PgliteDatabase;
  let prisma: PrismaClient;
  let spaceId: string;
  let botId: string;

  beforeAll(async () => {
    database = await openPgliteDatabase();
    prisma = database.prisma;
    await prisma.user.create({ data: { id: "ada", name: "ada", email: "ada@tangow.test" } });
    await bootstrapUserSpace(
      prisma,
      { id: "ada" },
      { signupsEnabled: "true", signupAllowlist: undefined },
    );
    ({ spaceId } = await prisma.spaceMember.findFirstOrThrow({ where: { userId: "ada" } }));
    botId = (
      await prisma.bot.create({ data: { spaceId, userId: "ada", name: "Bot", color: "#00C46A" } })
    ).id;
  }, 60_000);

  afterAll(() => database?.close());

  /** `senders` wrote one message each, oldest first. */
  async function conversation(
    id: string,
    userId: string,
    senders: { id: string; name: string; human?: boolean }[],
    inSpace = spaceId,
  ) {
    await prisma.externalConversation.create({
      data: {
        id,
        provider: "slack",
        workspaceId: "W1",
        externalKey: id,
        conversationId: id,
        spaceId: inSpace,
        botId,
        userId,
      },
    });
    await prisma.externalMessage.createMany({
      data: senders.map((sender, index) => ({
        externalConversationId: id,
        providerEventId: `event-${index}`,
        senderId: sender.id,
        senderName: sender.name,
        senderIsBot: !sender.human,
        content: "Hello",
        createdAt: new Date(Date.UTC(2026, 8, 1, 0, 0, index)),
      })),
    });
    return prisma.thread.create({
      data: { spaceId: inSpace, userId, externalConversationId: id, unread: true },
    });
  }

  it("reads the last 100 bot messages of each of the actor's conversations in the requested spaces", async () => {
    const sent = [
      ...Array(50).fill({ id: "sender-old", name: "Old" }),
      { id: "sender-pager", name: "Pager" },
      ...Array(98).fill({ id: "sender-ci", name: "CI" }),
      { id: "sender-pager", name: "Pager renamed" },
      ...Array(10).fill({ id: "sender-human", name: "Ada", human: true }),
    ];
    const first = await conversation("first", "ada", sent);
    const second = await conversation("second", "ada", sent);
    await conversation("private", "bea", [{ id: "sender-private", name: "Private" }]);
    const other = await createSpaceForMember(prisma, {
      currentSpaceId: spaceId,
      userId: "ada",
      name: "Other",
    });
    await conversation("elsewhere", "ada", [{ id: "sender-elsewhere", name: "Else" }], other.id);
    await prisma.sessionEntry.create({
      data: {
        id: "entry-1",
        sessionId: first.sessionId,
        seq: 0,
        type: "bot.text",
        payload: { blocks: [{ kind: "text", text: "Latest" }] },
        botId,
      },
    });
    await prisma.conversationSession.update({
      where: { id: first.sessionId },
      data: { headEntryId: "entry-1" },
    });

    const rows = vi.spyOn(
      Query.prototype as unknown as { handleDataRow(row: { fields: (string | null)[] }): void },
      "handleDataRow",
    );
    const listed = await createExternalConversationRepos(prisma).listForSpaces(
      { ...actor, userId: "ada", spaceId },
      [spaceId],
    );
    const senderRows = rows.mock.calls.flatMap(
      ([row]) => row.fields.find((field) => field?.startsWith("sender-")) ?? [],
    );
    rows.mockRestore();

    const automatedSenders = [
      { id: "sender-pager", name: "Pager" },
      { id: "sender-ci", name: "CI" },
    ];
    expect(listed.map(({ id }) => id).sort()).toEqual(["first", "second"]);
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "first",
          threadId: first.id,
          preview: "Latest",
          unread: true,
          automatedSenders,
        }),
        expect.objectContaining({
          id: "second",
          threadId: second.id,
          preview: "",
          automatedSenders,
        }),
      ]),
    );
    expect(senderRows).toHaveLength(200);
    expect(senderRows).not.toContain("sender-private");
    expect(senderRows).not.toContain("sender-elsewhere");
  });
});
