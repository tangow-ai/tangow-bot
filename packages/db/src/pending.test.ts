import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapUserSpace } from "./bootstrap-user.js";
import type { PrismaClient } from "./client.js";
import { listPendingForSpaces } from "./pending.js";
import type { PgliteDatabase } from "./pglite.test-support.js";
import { openPgliteDatabase } from "./pglite.test-support.js";
import { acceptSpaceInvitation, createSpaceForMember, createSpaceInvitations } from "./spaces.js";

const env = { signupsEnabled: "true", signupAllowlist: undefined };

describe("listPendingForSpaces", () => {
  let database: PgliteDatabase;
  let prisma: PrismaClient;
  let space: string;
  let otherSpace: string;

  beforeAll(async () => {
    database = await openPgliteDatabase();
    prisma = database.prisma;
    for (const id of ["ada", "bea"]) {
      await prisma.user.create({ data: { id, name: id, email: `${id}@tangow.test` } });
      await bootstrapUserSpace(prisma, { id }, env);
    }
    const home = (await prisma.spaceMember.findFirstOrThrow({ where: { userId: "ada" } })).spaceId;
    space = (
      await createSpaceForMember(prisma, { currentSpaceId: home, userId: "ada", name: "Team" })
    ).id;
    otherSpace = (await prisma.spaceMember.findFirstOrThrow({ where: { userId: "bea" } })).spaceId;
    const [invitation] = await createSpaceInvitations(prisma, {
      spaceId: space,
      userId: "ada",
      emails: ["bea@tangow.test"],
    });
    await acceptSpaceInvitation(prisma, { token: invitation!.id, userId: "bea" });
  }, 60_000);

  afterAll(() => database?.close());

  const pending = async (userId: string, spaceIds = [space]) =>
    (await listPendingForSpaces(prisma, userId, spaceIds)).get(space) ?? [];

  async function botThread(userId = "ada", spaceId = space) {
    const bot = await prisma.bot.create({
      data: { spaceId, userId, name: `Bot ${randomUUID().slice(0, 4)}`, color: "#00C46A" },
    });
    const thread = await prisma.thread.create({ data: { spaceId, userId, botId: bot.id } });
    return { botId: bot.id, threadId: thread.id, sessionId: thread.sessionId };
  }

  const heads = new Map<string, { seq: number; id: string }>();
  async function entry(
    sessionId: string,
    runId: string,
    botId: string,
    type: string,
    payload: object,
    id = randomUUID(),
  ) {
    const head = heads.get(sessionId);
    const seq = head ? head.seq + 1 : 0;
    heads.set(sessionId, { seq, id });
    await prisma.sessionEntry.create({
      data: {
        id,
        sessionId,
        seq,
        parentId: head?.id ?? null,
        type,
        payload,
        botId,
        runId,
        createdAt: new Date(Date.now() + heads.size * 1000 + seq),
      },
    });
    return id;
  }

  async function run(
    target: { botId: string; threadId: string },
    { userId = "ada", status = "waiting_input", spaceId = space } = {},
  ) {
    const owned = { spaceId, botId: target.botId, threadId: target.threadId, userId };
    const task = await prisma.task.create({
      data: { ...owned, prompt: "Work", status: "running" },
    });
    return (
      await prisma.run.create({ data: { ...owned, taskId: task.id, status, trigger: "user" } })
    ).id;
  }

  async function askCard(
    target: Awaited<ReturnType<typeof botThread>>,
    block: object,
    options = {},
  ) {
    const runId = await run(target, options);
    const entryId = await entry(target.sessionId, runId, target.botId, "assistant.ask", {
      block: { kind: "ask", ...block },
    });
    return { runId, entryId };
  }

  async function effectCard(
    target: Awaited<ReturnType<typeof botThread>>,
    card: object,
    runId?: string,
  ) {
    const id = runId ?? (await run(target));
    const effectId = randomUUID();
    const entryId = await entry(target.sessionId, id, target.botId, "effect.requested", {
      effectId,
      effectKind: "send",
      proposal: {},
      card: { kind: "ask", approvalEffectId: effectId, ...card },
    });
    return { runId: id, entryId, effectId };
  }

  it("lists a question its run is parked on (A1)", async () => {
    const target = await botThread();
    const { runId, entryId } = await askCard(target, { text: "Which city should I use?" });
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: target.botId } });
    expect(await pending("ada")).toContainEqual({
      botId: target.botId,
      botName: bot.name,
      avatarCharacter: null,
      groupId: null,
      groupName: null,
      runId,
      entryId,
      text: "Which city should I use?",
      card: { kind: "ask", text: "Which city should I use?" },
      createdAt: expect.any(String),
    });
  });

  it("lists approvals, proposals and drafts too (A2)", async () => {
    const target = await botThread();
    const approval = await effectCard(target, {
      text: "Run the deploy?",
      actions: [
        { id: "allow", label: "Allow" },
        { id: "deny", label: "Deny" },
      ],
    });
    const draft = await effectCard(target, {
      text: "Send this email?",
      draft: {
        app: { name: "Gmail", logo: null },
        recipients: [{ role: "to", address: "max@example.test" }],
        body: "Hello",
      },
    });
    const proposal = await askCard(target, { text: "Set up a daily digest?", proposal: "routine" });
    const texts = new Map((await pending("ada")).map((item) => [item.entryId, item.text]));
    expect(texts.get(approval.entryId)).toBe("Run the deploy?");
    expect(texts.get(draft.entryId)).toBe("Send this email?");
    expect(texts.get(proposal.entryId)).toBe("Set up a daily digest?");
  });

  it("leaves out runs that do not wait for an answer (A3)", async () => {
    const target = await botThread();
    for (const status of ["completed", "cancelled", "running", "waiting_takeover"]) {
      await askCard(target, { text: `Status ${status}` }, { status });
    }
    const texts = (await pending("ada")).map((item) => item.text);
    expect(texts.filter((text) => text.startsWith("Status"))).toEqual([]);
  });

  it("leaves out a run with no card and a card already answered (A4)", async () => {
    const target = await botThread();
    await run(target);
    const question = await askCard(target, { text: "Answered question" });
    await entry(target.sessionId, question.runId, target.botId, "card.answered", {
      target: question.entryId,
      answer: "Lisbon",
    });
    const approval = await effectCard(target, { text: "Approved effect" });
    await entry(target.sessionId, approval.runId, target.botId, "effect.resolved", {
      effectId: approval.effectId,
      decision: "approved",
    });
    const sent = await effectCard(target, { text: "Old draft" });
    await entry(target.sessionId, sent.runId, target.botId, "effect.resolved", {
      effectId: sent.effectId,
      decision: "approved",
    });
    const reopened = await entry(target.sessionId, sent.runId, target.botId, "effect.requested", {
      effectId: sent.effectId,
      effectKind: "send",
      proposal: {},
      card: { kind: "ask", text: "Send it again?", approvalEffectId: sent.effectId },
    });
    const listed = await pending("ada");
    const texts = listed.map((item) => item.text);
    expect(texts).not.toContain("Answered question");
    expect(texts).not.toContain("Approved effect");
    expect(texts).not.toContain("Old draft");
    expect(listed.find((item) => item.entryId === reopened)?.text).toBe("Send it again?");
  });

  it("leaves out archived bots and channels (A5)", async () => {
    const target = await botThread();
    await askCard(target, { text: "From an archived bot" });
    await prisma.bot.update({ where: { id: target.botId }, data: { archivedAt: new Date() } });
    expect((await pending("ada")).map((item) => item.text)).not.toContain("From an archived bot");
  });

  it("shows a channel's card only to the person whose run it is, naming someone else's bot (A6, A8)", async () => {
    const bot = await prisma.bot.create({
      data: { spaceId: space, userId: "ada", name: "Lead", color: "#00C46A" },
    });
    const group = await prisma.chatGroup.create({
      data: {
        spaceId: space,
        userId: "ada",
        name: "Kitchen",
        people: { create: [{ userId: "ada" }, { userId: "bea" }] },
      },
    });
    const thread = await prisma.thread.create({
      data: { spaceId: space, userId: "ada", groupId: group.id },
    });
    const target = { botId: bot.id, threadId: thread.id, sessionId: thread.sessionId };
    const { entryId } = await askCard(target, { text: "Bea's question" }, { userId: "bea" });
    expect((await pending("ada")).map((item) => item.entryId)).not.toContain(entryId);
    expect((await pending("bea")).find((item) => item.entryId === entryId)).toMatchObject({
      botId: bot.id,
      botName: "Lead",
      groupId: group.id,
      groupName: "Kitchen",
    });
    await prisma.chatGroupPerson.deleteMany({ where: { groupId: group.id, userId: "bea" } });
    expect((await pending("bea")).map((item) => item.entryId)).not.toContain(entryId);
  });

  it("files each card under its run's space, and only the person's spaces (A7)", async () => {
    const target = await botThread("bea", otherSpace);
    await askCard(target, { text: "In Bea's own space" }, { userId: "bea", spaceId: otherSpace });
    const bySpace = await listPendingForSpaces(prisma, "bea", [space, otherSpace]);
    expect(bySpace.get(otherSpace)?.map((item) => item.text)).toContain("In Bea's own space");
    expect(bySpace.get(space)?.map((item) => item.text) ?? []).not.toContain("In Bea's own space");
    const elsewhere = await listPendingForSpaces(prisma, "bea", [space]);
    expect([...elsewhere.keys()]).not.toContain(otherSpace);
  });

  it("follows a member's thread with a shared bot while it stays shared (A8)", async () => {
    const bot = await prisma.bot.create({
      data: {
        spaceId: space,
        userId: "ada",
        name: "Shared",
        color: "#00C46A",
        visibility: "space",
      },
    });
    const thread = await prisma.thread.create({
      data: { spaceId: space, userId: "bea", memberBotId: bot.id },
    });
    const target = { botId: bot.id, threadId: thread.id, sessionId: thread.sessionId };
    const { entryId } = await askCard(target, { text: "For Bea" }, { userId: "bea" });
    expect((await pending("bea")).find((item) => item.entryId === entryId)?.botId).toBe(bot.id);
    await prisma.bot.update({ where: { id: bot.id }, data: { visibility: "private" } });
    expect((await pending("bea")).map((item) => item.entryId)).not.toContain(entryId);
  });

  it("shows the card's words as plain text on one line, at most 200 characters (A9)", async () => {
    const target = await botThread();
    const short = await askCard(target, { text: "**Pick**\n\na  city" });
    const long = await askCard(target, { text: `${"x".repeat(198)}${"🙂".repeat(5)}` });
    const stepper = await askCard(target, {
      text: "",
      questions: [{ id: "q1", question: "Which fridge do you have?" }],
    });
    const texts = new Map((await pending("ada")).map((item) => [item.entryId, item.text]));
    expect(texts.get(short.entryId)).toBe("Pick a city");
    expect(texts.get(long.entryId)).toBe(`${"x".repeat(198)}🙂…`);
    expect(texts.get(stepper.entryId)).toBe("Which fridge do you have?");
  });

  it("orders oldest first and is empty when nothing waits (A10)", async () => {
    const listed = await pending("ada");
    expect(listed.map((item) => item.createdAt)).toEqual(
      [...listed.map((item) => item.createdAt)].sort(),
    );
    expect(await listPendingForSpaces(prisma, "nobody", [space])).toEqual(new Map());
  });
});
