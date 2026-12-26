import type { AdapterContext, MemoryCommitRequest } from "@tangow/adapter-kit";
import { ABOUT_YOU, MemoryConflictError } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MarkdownMemoryStore } from "./index.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("memory commits (PostgreSQL)", () => {
  const context: AdapterContext = {
    operationId: "memory-commit-test",
    traceId: "memory-commit-test",
    spaceId: "memory-commit-space",
    userId: "memory-commit-user",
    signal: new AbortController().signal,
  };
  let prisma: PrismaClient;
  let store: MarkdownMemoryStore;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    store = new MarkdownMemoryStore(prisma);
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.user.create({
      data: { id: context.userId, name: "Test", email: "memory@example.test" },
    });
    await prisma.organization.create({
      data: {
        id: context.spaceId,
        name: "Memory Test Organization",
        slug: context.spaceId,
        createdAt: new Date(),
        spaces: {
          create: {
            id: context.spaceId,
            name: "Memory Test Space",
            bots: {
              create: {
                id: "memory-commit-bot",
                userId: context.userId,
                name: "Memory Test Bot",
                color: "ink",
              },
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.memoryDocument.deleteMany({ where: { userId: context.userId, spaceId: null } });
      await prisma.user.deleteMany({ where: { id: context.userId } });
      await prisma.organization.deleteMany({ where: { id: context.spaceId } });
    } finally {
      await close();
    }
  });

  function request(path: string, content: string): MemoryCommitRequest {
    return {
      scope: "user",
      path,
      content,
      sourceRunId: `run-${content}`,
      sourceThreadId: `thread-${content}`,
    };
  }

  async function document(path: string) {
    return prisma.memoryDocument.findFirstOrThrow({
      where: { spaceId: context.spaceId, path },
      include: { revisions: { orderBy: { revision: "asc" } } },
    });
  }

  it.each([{ spaceId: context.spaceId }, { botId: "memory-commit-bot", userId: context.userId }])(
    "rejects a memory without a valid level %j",
    async (keys) => {
      await expect(
        prisma.memory.create({ data: { id: "invalid1", text: "invalid", ...keys } }),
      ).rejects.toThrow(/memories_level_check/);
    },
  );

  it.each([1, 4])(
    "saves parallel batches for %i people without dropping or duplicating facts",
    async (people) => {
      const users = Array.from({ length: people }, (_, i) => `batch-${people}-${i}`);
      await prisma.user.createMany({
        data: users.map((id) => ({ id, name: "Test", email: `${id}@example.test` })),
      });
      try {
        const facts = Array.from({ length: 10 }, (_, i) => `Fact ${i}`);
        await Promise.all(
          users.flatMap((userId) =>
            [...facts, ...facts].map((text) =>
              store.save(
                { scope: "user", text, sourceThreadId: null, sourceMessageId: null },
                { ...context, userId },
              ),
            ),
          ),
        );
        for (const userId of users) {
          const result = await store.read(
            { scope: "user", acrossSpaces: true },
            { ...context, userId },
          );
          expect(result.memories?.map((row) => row.text).sort()).toEqual(facts);
        }
      } finally {
        await prisma.user.deleteMany({ where: { id: { in: users } } });
      }
    },
  );

  it("reuses an active fact under contention while older workers can still append notes", async () => {
    const target = { scope: "bot", botId: "memory-commit-bot" } as const;
    const save = (text: string) =>
      store.save({ ...target, text, sourceThreadId: null, sourceMessageId: null }, context);
    const [first, same, other] = await Promise.all([save("Metric"), save("Metric"), save("UTC")]);
    expect(first.id).toMatch(/^[a-z0-9]{8}$/);
    expect(first.id).toBe(same.id);
    expect(other.id).not.toBe(first.id);
    await store.commit(
      { ...target, path: "MEMORY.md", mode: "append", content: "- Old worker" },
      context,
    );
    const snapshot = await store.read(target, context);
    expect(snapshot.documents.map((d) => d.content)).toContain("- Old worker");
    expect(snapshot.memories?.map((m) => m.text).sort()).toEqual(["Metric", "UTC"]);
    await prisma.memory.update({ where: { id: first.id }, data: { replacedById: other.id } });
    expect((await store.read(target, context)).memories).toMatchObject([{ text: "UTC" }]);
    expect((await save("Metric")).id).not.toBe(first.id);
    await prisma.memory.delete({ where: { id: other.id } });
    expect(await prisma.memory.findUnique({ where: { id: first.id } })).toBeNull();
  });

  const botId = "memory-commit-bot";
  const source = { sourceThreadId: null, sourceMessageId: null };
  const access = (id: string) => ({ id, botId, personal: "user" as const, team: true });
  const correct = (id: string, text: string) =>
    store.save(
      { ...source, scope: "bot", botId, text, replaces: { ...access(id), keepLevel: true } },
      context,
    );

  it.each(["user", "space", "bot", "team"] as const)(
    "corrects a %s memory in place and forgets its entire history",
    async (scope) => {
      const first = await store.save(
        {
          ...source,
          ...(scope === "user" || scope === "space" ? { scope } : { scope, botId }),
          text: "Room 12",
        },
        context,
      );
      const second = await correct(first.id, "Room 24");
      expect(second).toMatchObject({ scope, replaced: "Room 12" });
      const last = await correct(second.id, "Room 36");
      const stale = {
        message: "Memory already replaced.",
        current: { id: last.id, text: "Room 36" },
      };
      await expect(correct(first.id, "Room 13")).rejects.toMatchObject(stale);
      await expect(store.forget(access(first.id), context)).rejects.toMatchObject(stale);
      await store.forget(access(last.id), context);
      expect(await prisma.memory.count({ where: { text: { startsWith: "Room " } } })).toBe(0);
    },
  );

  it("commits one concurrent correction and rolls back the losing version", async () => {
    const first = await store.save({ ...source, scope: "space", text: "Office A" }, context);
    const results = await Promise.allSettled(
      ["Office B", "Office C"].map((text, i) =>
        store.save(
          {
            ...source,
            scope: "space",
            text,
            replaces: { ...access(first.id), botId: "bot-" + i, keepLevel: true },
          },
          context,
        ),
      ),
    );
    const rows = await prisma.memory.findMany({ where: { text: { startsWith: "Office " } } });
    expect(rows).toHaveLength(2);
    const current = rows.find((row) => row.replacedById === null)!;
    expect(rows.find((row) => row.id === first.id)?.replacedById).toBe(current.id);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "fulfilled",
          value: { scope: "space", id: current.id, replaced: "Office A" },
        }),
        expect.objectContaining({
          status: "rejected",
          reason: expect.objectContaining({
            message: "Memory already replaced.",
            current: { id: current.id, text: current.text },
          }),
        }),
      ]),
    );
  });

  it("reuses identical active facts and cannot form a cycle when two corrections swap texts", async () => {
    const save = (text: string) => store.save({ ...source, scope: "user", text }, context);
    const a = await save("First");
    const b = await save("Second");
    expect((await correct(a.id, "First")).id).toBe(a.id);
    const [left, right] = await Promise.all([correct(a.id, "Second"), correct(b.id, "First")]);
    expect(left.id === b.id || right.id === a.id).toBe(true);
    const rows = await prisma.memory.findMany({ where: { text: { in: ["First", "Second"] } } });
    expect(rows.filter((row) => row.replacedById === null)).toHaveLength(1);
    await store.forget(access(rows.find((row) => row.replacedById === null)!.id), context);
    expect(await prisma.memory.count({ where: { text: { in: ["First", "Second"] } } })).toBe(0);
  });

  it("keeps a moved fact when the API concurrently deletes the identical destination", async () => {
    const old = await store.save(
      { ...source, scope: "bot", botId, text: "Pickup at noon" },
      context,
    );
    const target = { ...source, scope: "space" as const, text: "Pickup at one" };
    const existing = await store.save(target, context);
    let moving!: Promise<{ id: string }>;
    await prisma.$transaction(async (tx) => {
      await tx.memory.delete({ where: { id: existing.id } });
      let finished = false;
      moving = store
        .save({ ...target, replaces: { ...access(old.id), keepLevel: false } }, context)
        .finally(() => {
          finished = true;
        });
      // Commit the delete only after the move has seen the old destination, either
      // waiting on this transaction or (without a row lock) already finished.
      await vi.waitFor(
        async () => {
          if (finished) return;
          const waiting = await tx.$queryRaw`
          SELECT 1 FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'
            AND transactionid = pg_current_xact_id()::xid`;
          expect(waiting).not.toHaveLength(0);
        },
        { timeout: 3000 },
      );
    });
    const moved = await moving;
    expect(
      await prisma.memory.findMany({ where: { text: { startsWith: "Pickup at " } } }),
    ).toMatchObject([
      {
        id: moved.id,
        text: target.text,
        botId: null,
        spaceId: context.spaceId,
        replacedById: null,
      },
    ]);
  });

  it("moves to an existing level without linking histories across owners", async () => {
    const team = await store.save({ ...source, scope: "team", botId, text: "Board time" }, context);
    const updated = await correct(team.id, "Board time Monday");
    const personal = await store.save(
      { ...source, scope: "user", text: "Board time Tuesday" },
      context,
    );
    const moved = await store.save(
      {
        ...source,
        scope: "user",
        text: "Board time Tuesday",
        replaces: { ...access(updated.id), keepLevel: false },
      },
      context,
    );
    expect(moved).toEqual({ ...personal, replaced: "Board time Monday" });
    expect(
      await prisma.memory.findMany({ where: { text: { startsWith: "Board time" } } }),
    ).toMatchObject([{ id: personal.id, userId: context.userId, replacedById: null }]);
  });

  it("lets a member correct team facts but rolls back a move or deletion without ownership", async () => {
    const member = { ...context, userId: "memory-member" };
    await prisma.user.create({
      data: { id: member.userId, name: "Member", email: "member@example.test" },
    });
    try {
      const team = await store.save(
        { ...source, scope: "team", botId, text: "Team time" },
        context,
      );
      const updated = await store.save(
        {
          ...source,
          scope: "team",
          botId,
          text: "Team time Friday",
          replaces: { ...access(team.id), personal: "space", keepLevel: true },
        },
        member,
      );
      const edit = { ...access(updated.id), personal: "space" as const };
      await expect(store.forget(edit, member)).rejects.toThrow("Memory not found.");
      await expect(
        store.save(
          {
            ...source,
            scope: "space",
            text: "Private time",
            replaces: { ...edit, keepLevel: false },
          },
          member,
        ),
      ).rejects.toThrow("Memory not found.");
      expect(await prisma.memory.count({ where: { text: "Private time" } })).toBe(0);
      expect(await prisma.memory.findUnique({ where: { id: updated.id } })).toMatchObject({
        text: "Team time Friday",
        replacedById: null,
      });
      await store.forget(access(updated.id), context);
    } finally {
      await prisma.user.delete({ where: { id: member.userId } });
    }
  });

  it("gives unknown and inaccessible ids the same error, even for an old version", async () => {
    const first = await store.save({ ...source, scope: "user", text: "Private A" }, context);
    const row = await correct(first.id, "Private B");
    const local = await store.save({ ...source, scope: "space", text: "Space A" }, context);
    const bot = await store.save({ ...source, scope: "bot", botId, text: "Bot A" }, context);
    const team = await store.save({ ...source, scope: "team", botId, text: "Shared A" }, context);
    for (const [edit, actor] of [
      [access("missing1"), context],
      [access(row.id), { ...context, userId: "someone-else" }],
      [{ ...access(first.id), personal: "space" }, context],
      [{ ...access(local.id), personal: false }, context],
      [access(local.id), { ...context, spaceId: "elsewhere" }],
      [{ ...access(bot.id), botId: "another" }, context],
      [access(bot.id), { ...context, userId: "someone-else" }],
      [{ ...access(team.id), team: false }, context],
    ] as const) {
      const error = { message: "Memory not found.", current: undefined };
      await expect(store.forget(edit, actor)).rejects.toMatchObject(error);
      await expect(
        store.save(
          {
            ...source,
            scope: "bot",
            botId,
            text: "Should never exist",
            replaces: { ...edit, keepLevel: false },
          },
          actor,
        ),
      ).rejects.toMatchObject(error);
    }
    expect(await prisma.memory.count({ where: { text: "Should never exist" } })).toBe(0);
    for (const { id } of [row, local, bot, team]) await store.forget(access(id), context);
  });

  it("dates a reconfirmed fact from its message, not compaction, and clears deleted sources", async () => {
    const space = await prisma.space.create({
      data: { id: "memory-temporary", organizationId: context.spaceId, name: "Temporary" },
    });
    const bot = await prisma.bot.create({
      data: { spaceId: space.id, userId: context.userId, name: "Test", color: "ink" },
    });
    const thread = await prisma.thread.create({
      data: { spaceId: space.id, botId: bot.id, userId: context.userId },
    });
    const message = await prisma.sessionEntry.create({
      data: {
        id: "source",
        sessionId: thread.sessionId,
        seq: 0,
        type: "user.message",
        payload: {},
      },
    });
    const here = { ...context, spaceId: space.id };
    const keys = { spaceId: space.id, userId: context.userId };
    await prisma.memory.createMany({
      data: [
        { ...keys, id: "older001", text: "Metric", createdAt: new Date("2026-06-01") },
        { ...keys, id: "newer001", text: "Imperial", createdAt: new Date("2026-06-02") },
      ],
    });
    const target = { scope: "space", text: "Metric", sourceThreadId: thread.id } as const;
    const confirmed = await store.save({ ...target, sourceMessageId: message.id }, here);
    expect(confirmed.id).toBe("older001");
    const read = () => prisma.memory.findUnique({ where: { id: confirmed.id } });
    expect(await read()).toMatchObject({ sourceMessageId: message.id, sourceThreadId: thread.id });
    expect((await store.read({ scope: "user" }, here)).memories?.map((row) => row.text)).toEqual([
      "Metric",
      "Imperial",
    ]);
    expect(await store.save({ ...target, sourceMessageId: null }, here)).toEqual(confirmed);
    const replacement = await store.save(
      {
        ...target,
        sourceMessageId: null,
        text: "Use centimetres",
        replaces: { ...access(confirmed.id), keepLevel: true },
      },
      here,
    );
    expect(await read()).toMatchObject({
      sourceMessageId: message.id,
      replacedById: replacement.id,
    });
    expect(await prisma.memory.findUnique({ where: { id: replacement.id } })).toMatchObject({
      sourceMessageId: null,
      sourceThreadId: thread.id,
    });
    await prisma.sessionEntry.delete({ where: { id: message.id } });
    expect(await read()).toMatchObject({ sourceMessageId: null, sourceThreadId: thread.id });
    await prisma.thread.delete({ where: { id: thread.id } });
    expect(await read()).toMatchObject({ sourceThreadId: null });
    await prisma.space.delete({ where: { id: space.id } });
    expect(await read()).toBeNull();
  });

  // Force both transactions to read the same snapshot before either can write.
  function overlappingCommits() {
    let reads = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    return storeWithConcurrentWrite(async () => {
      if (++reads === 2) release();
      await bothRead;
    });
  }

  it("serializes the first About you saves from two spaces into one document", async () => {
    const other = await prisma.space.create({
      data: { id: "memory-commit-other", organizationId: context.spaceId, name: "Other" },
    });
    const concurrentStore = overlappingCommits();
    const append = (spaceId: string, content: string) =>
      concurrentStore.commit({ ...ABOUT_YOU, content, mode: "append" }, { ...context, spaceId });
    const [first, second] = await Promise.all([
      append(context.spaceId, "Short replies"),
      append(other.id, "Metric units"),
    ]);

    expect(first.id).toBe(second.id);
    const docs = await prisma.memoryDocument.findMany({
      where: { userId: context.userId, spaceId: null },
    });
    expect(docs).toMatchObject([{ scope: "user", botId: null, path: "About you.md", revision: 2 }]);
    expect(docs[0]!.content.split("\n").sort()).toEqual(["Metric units", "Short replies"]);
  });

  it.each(["user", "bot"] as const)(
    "retries overlapping %s saves with fresh revisions and matching history",
    async (scope) => {
      const path = `concurrent-${scope}.md`;
      const write = (content: string): MemoryCommitRequest => ({
        ...request(path, content),
        scope,
        botId: scope === "bot" ? "memory-commit-bot" : undefined,
      });
      const initial = await store.commit(write("initial"), context);
      const concurrentStore = overlappingCommits();

      const results = await Promise.allSettled([
        concurrentStore.commit(write("first"), context),
        concurrentStore.commit(write("second"), context),
      ]);

      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
      const saved = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      expect(saved.map((result) => result.revision).sort()).toEqual([2, 3]);
      const current = await document(path);
      expect(current.revision).toBe(3);
      expect(current.content).toBe(saved.find((result) => result.revision === 3)!.content);
      expect(current.revisions).toHaveLength(3);
      for (const result of [initial, ...saved]) {
        expect(
          current.revisions.find((revision) => revision.revision === result.revision),
        ).toMatchObject({
          documentId: result.id,
          revision: result.revision,
          content: result.content,
          sourceRunId: `run-${result.content}`,
          sourceThreadId: `thread-${result.content}`,
        });
      }
    },
  );

  it("keeps both facts when two appends overlap on the same document", async () => {
    const path = "concurrent-append.md";
    const append = (content: string): MemoryCommitRequest => ({
      ...request(path, content),
      content: `- ${content}`,
      mode: "append",
    });
    await store.commit(append("initial"), context);
    const concurrentStore = overlappingCommits();

    const results = await Promise.allSettled([
      concurrentStore.commit(append("first"), context),
      concurrentStore.commit(append("second"), context),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    const current = await document(path);
    expect(current.revision).toBe(3);
    expect(current.content.split("\n").sort()).toEqual(["- first", "- initial", "- second"]);
    expect(current.content.startsWith("- initial\n")).toBe(true);
    expect(current.revisions.map((revision) => revision.content)).toEqual([
      "- initial",
      expect.stringMatching(/^- initial\n- (first|second)$/),
      current.content,
    ]);
  });

  it.each([false, true])(
    "rolls back a rejected history insert and permits a caller retry (existing: %s)",
    async (existing) => {
      const path = `rejected-${existing}.md`;
      if (existing) await store.commit(request(path, "initial"), context);
      const before = await prisma.memoryDocument.findMany({
        where: { spaceId: context.spaceId, path },
        include: { revisions: true },
      });
      let inserts = 0;
      const rejectingStore = new MarkdownMemoryStore(
        prisma.$extends({
          query: {
            memoryRevision: {
              async create({ args, query }) {
                inserts += 1;
                // Make PostgreSQL reject the history row after the document write.
                return query({
                  ...args,
                  data: {
                    ...args.data,
                    document: undefined,
                    documentId: "missing-memory-document",
                  },
                });
              },
            },
          },
        }) as PrismaClient,
      );

      await expect(rejectingStore.commit(request(path, "rejected"), context)).rejects.toMatchObject(
        {
          code: "P2003",
        },
      );
      expect(inserts).toBe(1);
      expect(
        await prisma.memoryDocument.findMany({
          where: { spaceId: context.spaceId, path },
          include: { revisions: true },
        }),
      ).toEqual(before);

      const retried = await store.commit(request(path, "rejected"), context);
      expect(retried.revision).toBe(existing ? 2 : 1);
      const current = await document(path);
      expect(current.revisions).toHaveLength(retried.revision);
      expect(current.revisions.at(-1)).toMatchObject({
        revision: retried.revision,
        content: retried.content,
      });
    },
  );

  function storeWithConcurrentWrite(afterRead: () => Promise<void>) {
    return new MarkdownMemoryStore(
      prisma.$extends({
        query: {
          memoryDocument: {
            async findFirst({ args, query }) {
              const result = await query(args);
              await afterRead();
              return result;
            },
          },
        },
      }) as PrismaClient,
    );
  }

  it("refuses an edit when a concurrent append forces a retry past its loaded revision", async () => {
    const path = "stale.md";
    const initial = await store.commit(request(path, "initial"), context);
    let attempts = 0;
    const editor = storeWithConcurrentWrite(async () => {
      attempts += 1;
      if (attempts === 1) {
        await store.commit({ ...request(path, "fact"), mode: "append" }, context);
      }
    });

    await expect(
      editor.commit({ ...request(path, "draft"), expectedRevision: initial.revision }, context),
    ).rejects.toThrow(MemoryConflictError);
    expect(attempts).toBe(2);
    const current = await document(path);
    expect(current).toMatchObject({ revision: 2, content: "initial\nfact" });
    expect(current.revisions).toHaveLength(2);
  });

  it("bounds conflict retries, preserves only committed saves, and allows a later retry", async () => {
    const path = "exhausted.md";
    await store.commit(request(path, "initial"), context);
    let attempts = 0;
    const conflictingStore = storeWithConcurrentWrite(async () => {
      // Invalidate every attempted snapshot with a separate committed save.
      attempts += 1;
      await store.commit(request(path, `winner-${attempts}`), context);
    });

    await expect(conflictingStore.commit(request(path, "rejected"), context)).rejects.toMatchObject(
      {
        code: "P2034",
      },
    );
    expect(attempts).toBe(3);
    const current = await document(path);
    expect(current).toMatchObject({ revision: 4, content: "winner-3" });
    expect(current.revisions.map(({ revision, content }) => ({ revision, content }))).toEqual([
      { revision: 1, content: "initial" },
      { revision: 2, content: "winner-1" },
      { revision: 3, content: "winner-2" },
      { revision: 4, content: "winner-3" },
    ]);

    const retried = await store.commit(request(path, "rejected"), context);
    expect(retried.revision).toBe(5);
    const afterRetry = await document(path);
    expect(afterRetry).toMatchObject({ revision: 5, content: "rejected" });
    expect(afterRetry.revisions).toHaveLength(5);
    expect(afterRetry.revisions.at(-1)).toMatchObject({ revision: 5, content: "rejected" });
  });
});
