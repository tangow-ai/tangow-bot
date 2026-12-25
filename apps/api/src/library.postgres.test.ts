import { createHash, randomUUID } from "node:crypto";
import type { Actor } from "@tangow/contracts";
import type { PrismaClient } from "@tangow/db";
import { createDb, requireMembership } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listLibraryArtifacts } from "./search.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("the Library (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let counter = 0;
  const suffix = randomUUID().slice(0, 8);
  const created = { organizations: [] as string[], users: [] as string[] };

  beforeAll(() => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: { in: created.organizations } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await close();
  });

  type Delivery = { id: string; name: string; botId: string | null };
  type Place = { id: string; sessionId: string; spaceId: string };

  /** A space with two people in it, and what it takes to leave files in their threads and channels. */
  async function world() {
    const key = `${suffix}-${++counter}`;
    const [ana, ben] = [`ana-${key}`, `ben-${key}`];
    for (const id of [ana, ben]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@tangow.test`, emailVerified: false },
      });
    }
    created.users.push(ana, ben);
    const organizationId = `org-${key}`;
    await prisma.organization.create({
      data: { id: organizationId, name: key, slug: organizationId, createdAt: new Date() },
    });
    created.organizations.push(organizationId);
    const newSpace = async (name: string, isDefault: boolean, members: string[]) => {
      const id = `space-${name}-${key}`;
      await prisma.space.create({
        data: { id, organizationId, name, isDefault, createdByUserId: ana },
      });
      for (const userId of members) {
        const member = await prisma.member.upsert({
          where: { organizationId_userId: { organizationId, userId } },
          create: {
            id: `member-${userId}`,
            organizationId,
            userId,
            role: "member",
            createdAt: new Date(),
          },
          update: {},
        });
        await prisma.spaceMember.create({
          data: {
            id: `sm-${id}-${userId}`,
            spaceId: id,
            organizationId,
            userId: member.userId,
            createdAt: new Date(),
          },
        });
      }
      return id;
    };
    const spaceId = await newSpace("main", true, [ana, ben]);
    const actor: Actor = { spaceId, userId: ana };
    const nextSeq = new Map<string, number>();
    const lastEntry = new Map<string, string>();
    let clock = Date.UTC(2026, 11, 1);

    const bot = (
      userId: string,
      over: { name?: string; visibility?: string; archived?: boolean; parentBotId?: string } = {},
    ) =>
      prisma.bot.create({
        data: {
          spaceId,
          userId,
          name: over.name ?? `Bot ${++counter}`,
          color: "#00C46A",
          visibility: over.visibility ?? "private",
          archivedAt: over.archived ? new Date() : null,
          parentBotId: over.parentBotId,
        },
      });
    const botThread = (userId: string, botId: string, shared = false): Promise<Place> =>
      prisma.thread.create({
        data: { spaceId, userId, ...(shared ? { memberBotId: botId } : { botId }) },
      });
    /** A channel; its member bots default to one active bot, and `memberBotIds` replaces them. */
    const channel = async (
      people: string[],
      over: { archived?: boolean; memberBotIds?: string[] } = {},
    ) => {
      const memberBotIds = over.memberBotIds ?? [(await bot(people[0]!)).id];
      const group = await prisma.chatGroup.create({
        data: {
          spaceId,
          userId: people[0]!,
          name: `Channel ${++counter}`,
          archivedAt: over.archived ? new Date() : null,
          people: { create: people.map((userId) => ({ userId })) },
          members: { create: memberBotIds.map((botId) => ({ botId })) },
        },
      });
      const thread = await prisma.thread.create({
        data: { spaceId, userId: people[0]!, groupId: group.id },
      });
      return { group, thread: thread as Place };
    };

    /** A file stored by a run, the way storeThreadArtifact stores it. */
    const file = (
      over: {
        userId?: string;
        botId?: string | null;
        groupId?: string;
        name?: string;
        runId?: string | null;
        mimeType?: string;
        isWidget?: boolean;
        isLinkPreview?: boolean;
        space?: string;
      } & ({ capture: true } | { capture?: false }) = {},
    ) => {
      const id = randomUUID();
      const hash = createHash("sha256").update(id).digest("hex");
      clock += 1000;
      return prisma.artifact.create({
        data: {
          id,
          spaceId: over.space ?? spaceId,
          userId: over.userId ?? ana,
          botId: over.botId,
          groupId: over.groupId,
          runId: over.runId === undefined ? "run-1" : over.runId,
          name: over.capture ? `screen-${hash.slice(0, 12)}.png` : (over.name ?? `file-${id}.txt`),
          mimeType: over.mimeType ?? "text/plain",
          isWidget: over.isWidget ?? false,
          isLinkPreview: over.isLinkPreview ?? false,
          size: 3,
          hash,
          storageKey: id,
          createdAt: new Date(clock),
        },
      });
    };

    /** Messages in a thread, each holding the files it names. */
    const say = async (
      place: Place,
      messages: Array<{ files: Delivery[]; runId?: string; type?: string }>,
    ) => {
      const ids: string[] = [];
      const rows = messages.map((message) => {
        const seq = nextSeq.get(place.id) ?? 0;
        nextSeq.set(place.id, seq + 1);
        const id = randomUUID();
        const parentId = lastEntry.get(place.id) ?? null;
        lastEntry.set(place.id, id);
        ids.push(id);
        return {
          id,
          sessionId: place.sessionId,
          seq,
          parentId,
          type: message.type ?? "assistant.text",
          botId: message.type === "user.message" ? null : (message.files[0]?.botId ?? null),
          runId: message.type === "user.message" ? null : (message.runId ?? "run-1"),
          payload: {
            ...(message.type === "user.message" ? { source: "app" } : {}),
            blocks: message.files.map((f) => ({
              kind: "file",
              artifactId: f.id,
              mimeType: "text/plain",
              name: f.name,
              size: 3,
            })),
          },
        };
      });
      await prisma.sessionEntry.createMany({ data: rows });
      return ids;
    };
    const clear = async (place: Place) => {
      const seq = nextSeq.get(place.id) ?? 0;
      nextSeq.set(place.id, seq + 1);
      await prisma.sessionEntry.create({
        data: {
          id: randomUUID(),
          sessionId: place.sessionId,
          seq,
          parentId: null,
          type: "clear",
          payload: {},
        },
      });
    };
    /** A file stored and posted in one message. */
    const deliver = async (
      place: Place,
      over: Parameters<typeof file>[0] & { runId?: string | null } = {},
    ) => {
      const stored = await file(over);
      const [messageId] = await say(place, [{ files: [stored] }]);
      return { ...stored, messageId: messageId! };
    };
    /** A run of a sub-bot answering its parent: the thread hides what it writes. */
    const hiddenRun = async (place: Place, parentBotId: string) => {
      const sub = await bot(ana, { parentBotId });
      const task = await prisma.task.create({
        data: {
          spaceId,
          botId: sub.id,
          threadId: place.id,
          userId: ana,
          prompt: "x",
          status: "running",
        },
      });
      const run = await prisma.run.create({
        data: {
          spaceId,
          botId: sub.id,
          threadId: place.id,
          taskId: task.id,
          userId: ana,
          status: "completed",
          trigger: "bot_message",
        },
      });
      return run.id;
    };
    const ids = async (as: Actor = actor) =>
      (await listLibraryArtifacts(prisma, as)).map((e) => e.id);

    return {
      ana,
      ben,
      spaceId,
      actor,
      newSpace,
      bot,
      botThread,
      channel,
      file,
      say,
      clear,
      deliver,
      hiddenRun,
      ids,
      list: (as: Actor = actor) => listLibraryArtifacts(prisma, as),
    };
  }

  describe("space (B3, B3b)", () => {
    it("lists the request space only, and a space the person is not in falls back to their own", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      const here = await w.deliver(thread, { botId: bot.id });
      const elsewhere = await w.newSpace("other", false, [w.ana]);
      const otherBot = await prisma.bot.create({
        data: { spaceId: elsewhere, userId: w.ana, name: "Elsewhere", color: "#00C46A" },
      });
      const otherThread = await prisma.thread.create({
        data: { spaceId: elsewhere, userId: w.ana, botId: otherBot.id },
      });
      const there = await w.deliver(otherThread, { botId: otherBot.id, space: elsewhere });
      const foreign = await w.newSpace("foreign", false, [w.ben]);

      expect(await w.ids()).toEqual([here.id]);
      expect(await w.ids({ ...w.actor, spaceId: elsewhere })).toEqual([there.id]);
      const fallback = await requireMembership(prisma, w.ana, w.actor.email, foreign);
      expect(fallback.spaceId).toBe(w.spaceId);
      expect(await w.ids(fallback)).toEqual([here.id]);
    });
  });

  describe("access (B4)", () => {
    it("shows a file of a bot shared with the person, in their own thread", async () => {
      const w = await world();
      const shared = await w.bot(w.ben, { visibility: "space" });
      const thread = await w.botThread(w.ana, shared.id, true);
      const delivered = await w.deliver(thread, { botId: shared.id });
      expect(await w.ids()).toEqual([delivered.id]);
    });

    it("hides the files of a bot that stopped being shared", async () => {
      const w = await world();
      const unshared = await w.bot(w.ben);
      const thread = await w.botThread(w.ana, unshared.id, true);
      await w.deliver(thread, { botId: unshared.id });
      expect(await w.ids()).toEqual([]);
    });

    it("hides the files of an archived bot's thread", async () => {
      const w = await world();
      const archived = await w.bot(w.ana, { archived: true });
      await w.deliver(await w.botThread(w.ana, archived.id), { botId: archived.id });
      expect(await w.ids()).toEqual([]);
    });

    it("hides a file whose message was cleared from the history", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      await w.deliver(thread, { botId: bot.id });
      await w.clear(thread);
      expect(await w.ids()).toEqual([]);
    });

    it("hides a file only a hidden run posted", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      const stored = await w.file({ botId: bot.id });
      await w.say(thread, [{ files: [stored], runId: await w.hiddenRun(thread, bot.id) }]);
      expect(await w.ids()).toEqual([]);
    });

    it("hides the files of a channel the person is not in", async () => {
      const w = await world();
      const bot = await w.bot(w.ben);
      const { group, thread } = await w.channel([w.ben]);
      await w.deliver(thread, { botId: bot.id, userId: w.ben, groupId: group.id });
      expect(await w.ids()).toEqual([]);
    });

    it("shows a channel's files, named after a bot that is archived, unless no active bot is left", async () => {
      const w = await world();
      const archived = await w.bot(w.ben, { archived: true, name: "Retired" });
      const { group, thread } = await w.channel([w.ben, w.ana]);
      const abandoned = await w.channel([w.ben, w.ana], { memberBotIds: [archived.id] });
      await w.deliver(abandoned.thread, {
        botId: archived.id,
        userId: w.ben,
        groupId: abandoned.group.id,
      });
      const delivered = await w.deliver(thread, {
        botId: archived.id,
        userId: w.ben,
        groupId: group.id,
      });
      expect(await w.list()).toEqual([
        expect.objectContaining({
          id: delivered.id,
          groupId: group.id,
          botName: "Retired",
          messageId: delivered.messageId,
        }),
      ]);
    });

    it("leaves out an archived channel and shows it again once restored (B4c)", async () => {
      const w = await world();
      const bot = await w.bot(w.ben);
      const { group, thread } = await w.channel([w.ben, w.ana], { archived: true });
      const delivered = await w.deliver(thread, {
        botId: bot.id,
        userId: w.ben,
        groupId: group.id,
      });
      expect(await w.ids()).toEqual([]);
      await prisma.chatGroup.update({ where: { id: group.id }, data: { archivedAt: null } });
      expect(await w.ids()).toEqual([delivered.id]);
    });
  });

  describe("what counts (B5)", () => {
    it("keeps widgets, images and any type; leaves out sends, link previews and captures", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      const kept = [
        await w.deliver(thread, { botId: bot.id, isWidget: true, mimeType: "text/html" }),
        await w.deliver(thread, { botId: bot.id, mimeType: "image/png", name: "chart.png" }),
        await w.deliver(thread, { botId: bot.id, mimeType: "application/pdf", name: "a.pdf" }),
        await w.deliver(thread, { botId: bot.id, name: "screen-abcdef123456.png" }),
      ];
      await w.deliver(thread, { botId: bot.id, runId: null });
      await w.deliver(thread, { botId: bot.id, isLinkPreview: true });
      await w.deliver(thread, { botId: bot.id, capture: true });
      expect((await w.ids()).sort()).toEqual(kept.map((f) => f.id).sort());
    });
  });

  describe("versions (B6, B4b)", () => {
    it("makes one entry of a bot's versions of a name, carried by the newest and its latest message", async () => {
      const w = await world();
      const [one, other] = [await w.bot(w.ana), await w.bot(w.ana)];
      const thread = await w.botThread(w.ana, one.id);
      const otherThread = await w.botThread(w.ana, other.id);
      await w.deliver(thread, { botId: one.id, name: "brief.md" });
      const second = await w.deliver(thread, { botId: one.id, name: "brief.md" });
      const newest = await w.deliver(thread, { botId: one.id, name: "brief.md" });
      const [recited] = await w.say(thread, [{ files: [newest], type: "user.message" }]);
      const twin = await w.deliver(otherThread, { botId: other.id, name: "brief.md" });

      const entries = await w.list();
      expect(entries.map((e) => [e.id, e.versions.length, e.messageId])).toEqual([
        [twin.id, 1, twin.messageId],
        [newest.id, 3, recited],
      ]);
      // Every version, newest first, with the message that carries each one.
      expect(entries[1]?.versions.slice(0, 2).map((v) => [v.id, v.messageId])).toEqual([
        [newest.id, recited],
        [second.id, second.messageId],
      ]);
    });

    it("does not count, nor carry an entry with, a version a hidden run posted", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      await w.deliver(thread, { botId: bot.id, name: "plan.md" });
      const second = await w.deliver(thread, { botId: bot.id, name: "plan.md" });
      const hidden = await w.file({ botId: bot.id, name: "plan.md" });
      await w.say(thread, [{ files: [hidden], runId: await w.hiddenRun(thread, bot.id) }]);

      const entries = await w.list();
      expect(entries).toEqual([
        expect.objectContaining({ id: second.id, messageId: second.messageId }),
      ]);
      expect(entries[0]?.versions).toHaveLength(2);
    });
  });

  describe("botName (B7b)", () => {
    it("is null with the bot id when the bot no longer exists", async () => {
      const w = await world();
      const bot = await w.bot(w.ben);
      const { group, thread } = await w.channel([w.ben, w.ana]);
      const delivered = await w.deliver(thread, {
        botId: bot.id,
        userId: w.ben,
        groupId: group.id,
      });
      await prisma.bot.delete({ where: { id: bot.id } });
      expect(await w.list()).toEqual([
        expect.objectContaining({ id: delivered.id, botId: null, botName: null }),
      ]);
    });
  });

  describe("window (B7, B7d)", () => {
    it("renders 300 of 301 visible files, the oldest left out", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      const files = [];
      for (let i = 0; i < 301; i++) files.push(await w.file({ botId: bot.id }));
      await w.say(
        thread,
        files.map((stored) => ({ files: [stored] })),
      );

      const listed = await w.ids();
      expect(listed).toHaveLength(300);
      expect(listed).not.toContain(files[0]!.id);
    });

    it("reaches ten visible files older than 150 invisible ones", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      const thread = await w.botThread(w.ana, bot.id);
      const visible = [];
      for (let i = 0; i < 10; i++) visible.push(await w.file({ botId: bot.id }));
      await w.say(
        thread,
        visible.map((stored) => ({ files: [stored] })),
      );
      for (let i = 0; i < 150; i++) await w.file({ botId: bot.id });

      expect((await w.ids()).sort()).toEqual(visible.map((f) => f.id).sort());
    });

    it("returns nothing, after ten pages at most, when every candidate is invisible", async () => {
      const w = await world();
      const bot = await w.bot(w.ana);
      await w.botThread(w.ana, bot.id);
      await prisma.artifact.createMany({
        data: Array.from({ length: 1100 }, (_, i) => ({
          id: randomUUID(),
          spaceId: w.spaceId,
          userId: w.ana,
          botId: bot.id,
          runId: "run-1",
          name: `f-${i}.txt`,
          mimeType: "text/plain",
          size: 3,
          hash: `h-${i}`,
          storageKey: `k-${i}`,
        })),
      });
      const pages = vi.spyOn(prisma.artifact, "findMany");
      expect(await w.list()).toEqual([]);
      expect(pages).toHaveBeenCalledTimes(10);
      pages.mockRestore();
    });
  });
});
