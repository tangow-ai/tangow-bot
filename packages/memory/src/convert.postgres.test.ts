import { ABOUT_YOU } from "@tangow/adapter-kit";
import type { PrismaClient } from "@tangow/db";
import { createDb } from "@tangow/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { convertMemories, purgeConvertedRevisions } from "./convert.js";
import { MarkdownMemoryStore } from "./index.js";

const url = process.env.DATABASE_URL;
const postgres = process.env.VERIFY_DATABASE && url ? describe.sequential : describe.skip;
const context = {
  userId: "owner",
  spaceId: "one",
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
};
const main = { userId: "owner", spaceId: "one", scope: "user", path: "MEMORY.md" };
const personal = { ...main, spaceId: null, path: ABOUT_YOU.path };
const bot = { ...main, botId: "guide", scope: "bot" };
const team = { ...bot, scope: "team" };

postgres("legacy memory conversion", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let store: MarkdownMemoryStore;

  beforeAll(async () => {
    db = createDb(url!);
    prisma = db.prisma;
    store = new MarkdownMemoryStore(prisma);
    // The integration harness gives each suite a separate, freshly migrated database.
    expect(await prisma.memoryDocument.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    await convertMemories(prisma, "apply");
    expect(await prisma.memory.count()).toBe(0);
    await prisma.user.createMany({
      data: ["owner", "member"].map((id) => ({ id, name: id, email: `${id}@example.test` })),
    });
    await prisma.organization.create({
      data: {
        id: "org",
        slug: "org",
        name: "Test",
        createdAt: new Date(),
        spaces: {
          create: [
            {
              id: "one",
              name: "One",
              bots: {
                create: ["guide", "other", "archived"].map((id) => ({
                  id,
                  name: id,
                  userId: "owner",
                  color: "ink",
                  visibility: "space",
                  archivedAt: id === "archived" ? new Date() : null,
                })),
              },
            },
            { id: "two", name: "Two" },
          ],
        },
      },
    });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await db?.pool.end();
  });

  it("previews and converts only plain items at their exact audiences and first dates", async () => {
    const createdAt = new Date("2025-01-01");
    const first = new Date("2025-02-01");
    const later = new Date("2025-03-01");
    const notes = [
      "- Parent",
      "  - Child",
      "- Wrapped",
      "continuation",
      "",
      "- [x] Task",
      "- **Bold**",
      "- `inline`",
      "",
      "    - indented",
      "",
      "| A | B |",
      "| - | - |",
      "| - cell | B |",
      "- ambiguous | row",
      "",
      "- Parent with shallow indentation",
      " - child",
      "",
      "```",
      "- code",
      "```",
      "",
      "## Project Birch",
      "- Uses MySQL",
      "",
    ].join("\r\n");
    const content = `- First  \r\n* Second\r\n+ Café 🫖\r\n${notes}`;
    await prisma.memoryDocument.create({
      data: {
        ...personal,
        id: "person",
        revision: 3,
        content,
        createdAt,
        revisions: {
          create: [
            { revision: 1, content: "First  \n- Second part", createdAt },
            {
              revision: 2,
              content: "- First\n- Second   ",
              createdAt: first,
              sourceThreadId: "unknown",
            },
            { revision: 3, content, createdAt: later },
          ],
        },
      },
    });
    await prisma.memory.createMany({
      data: [
        { id: "current1", userId: "owner", spaceId: "one", text: "Existing", createdAt },
        { id: "history1", userId: "owner", spaceId: "one", text: "Same", replacedById: "current1" },
      ],
    });
    await prisma.memoryDocument.createMany({
      data: [
        { ...main, content: "- Same\n- Existing  \n- Same  " },
        { ...main, content: "# Space memory\n\n- Same" },
        {
          ...main,
          spaceId: "two",
          content: "# User memory\n\nAccount-wide preferences live here.\n- Same",
        },
        {
          ...main,
          userId: "member",
          content:
            "# Space memory\r\n\r\nPreferences and context kept within this space live here.\r\n- Same",
        },
        { ...main, content: "## Never do this\n- Push straight to main" },
        { ...main, content: "No longer true:\n- The office is in Lyon" },
        { ...bot, content: "# guide\n\n- Same" },
        { ...bot, userId: "member", content: "- Same" },
        { ...team, content: "- Same", createdAt },
        { ...team, botId: "other", content: "- Same" },
      ],
    });
    const excluded = [
      { ...main, path: "Other.md" },
      { ...main, path: "Archived bots/Old/MEMORY.md" },
      { ...bot, botId: "archived" },
      { ...team, userId: "member" },
      { ...bot, spaceId: "two" },
      { ...main, scope: "team" },
      { ...personal, path: "MEMORY.md" },
      { ...main, userId: "missing" },
    ];
    await prisma.memoryDocument.createMany({
      data: excluded.map((doc) => ({ ...doc, content: "- Private" })),
    });
    const before = await prisma.memoryDocument.findMany({
      orderBy: { id: "asc" },
      include: { revisions: true },
    });
    const preview = await convertMemories(prisma, "dry-run");
    expect(preview).toEqual({
      user: { documents: 1, convertible: 3, notes: 11, keptForContext: 1, duplicates: 0 },
      space: { documents: 6, convertible: 6, notes: 2, keptForContext: 2, duplicates: 3 },
      bot: { documents: 2, convertible: 2, notes: 0, keptForContext: 0, duplicates: 0 },
      team: { documents: 2, convertible: 2, notes: 0, keptForContext: 0, duplicates: 0 },
    });
    expect(
      await prisma.memoryDocument.findMany({
        orderBy: { id: "asc" },
        include: { revisions: true },
      }),
    ).toEqual(before);
    expect(await prisma.memory.count()).toBe(2);

    expect(await convertMemories(prisma, "apply")).toEqual(preview);
    const rows = await prisma.memory.findMany({ where: { replacedById: null } });
    expect(
      rows
        .filter((row) => row.text === "Same")
        .map(({ userId, spaceId, botId }) => [userId, spaceId, botId])
        .sort(),
    ).toEqual(
      [
        ["owner", "one", null],
        ["owner", "two", null],
        ["member", "one", null],
        ["owner", "one", "guide"],
        ["member", "one", "guide"],
        [null, "one", "guide"],
        [null, "one", "other"],
      ].sort(),
    );
    expect(rows.find((row) => row.id === "current1")?.createdAt).toEqual(createdAt);
    expect(rows.find((row) => row.botId === "guide" && !row.userId)?.createdAt).toEqual(createdAt);
    expect(
      rows
        .filter((row) => row.spaceId === null)
        .map((row) => [row.text, row.createdAt])
        .sort(),
    ).toEqual(
      [
        ["First", first],
        ["Second", first],
        ["Café 🫖", later],
      ].sort(),
    );
    expect(rows.every((row) => !row.sourceMessageId && !row.sourceThreadId)).toBe(true);
    expect(rows).toHaveLength(11);
    const person = await store.read(ABOUT_YOU, context);
    expect(person.documents).toMatchObject([{ content: notes, revision: 4 }]);
    expect(
      await prisma.memoryDocument.count({ where: { content: "- Private", revision: 1 } }),
    ).toBe(excluded.length);
    const space = await store.read({ scope: "user" }, context);
    expect(space.documents.map((doc) => doc.content)).toEqual(
      expect.arrayContaining([
        "## Never do this\n- Push straight to main",
        "No longer true:\n- The office is in Lyon",
      ]),
    );
    expect(await prisma.memoryRevision.count({ where: { documentId: "person" } })).toBe(4);

    await prisma.memory.delete({ where: { id: rows.find((row) => row.text === "Second")!.id } });
    await convertMemories(prisma, "apply");
    expect(await store.read(ABOUT_YOU, context)).toMatchObject({ documents: person.documents });
    expect(await prisma.memory.count({ where: { text: "Second" } })).toBe(0);
    expect(await prisma.memory.count()).toBe(11);
  });

  it("resumes after a failed revision insert without keeping a partial conversion", async () => {
    await prisma.memoryDocument.create({ data: { ...main, id: "a", content: "- Committed" } });
    await prisma.memoryDocument.create({
      data: {
        ...main,
        id: "b",
        content: "- Retry",
        revisions: { create: { revision: 2, content: "conflict" } },
      },
    });
    await expect(convertMemories(prisma, "apply")).rejects.toMatchObject({
      message:
        "Memory conversion stopped at document b (PrismaClientKnownRequestError P2002 23505).",
    });
    expect(await prisma.memoryDocument.findUnique({ where: { id: "b" } })).toMatchObject({
      revision: 1,
      content: "- Retry",
    });
    const where = { text: { in: ["Committed", "Retry"] } };
    expect(await prisma.memory.findMany({ where })).toMatchObject([{ text: "Committed" }]);
    await prisma.memoryRevision.deleteMany({ where: { documentId: "b" } });
    await convertMemories(prisma, "apply");
    expect(await prisma.memory.count({ where })).toBe(2);
    expect(await prisma.memoryDocument.findUnique({ where: { id: "a" } })).toMatchObject({
      revision: 2,
      content: "",
    });
  });

  it("purges only history before the latest conversion, even after edits and deletion", async () => {
    const member = { ...context, userId: "member" };
    const note = { scope: "user", path: "other.md" } as const;
    const untouched = await store.commit({ ...note, content: "- Keep history" }, member);
    await store.commit({ ...note, content: "Edited note" }, member);
    const original = await store.commit({ ...ABOUT_YOU, content: "Old prose" }, member);
    await store.commit({ ...ABOUT_YOU, content: "- First fact" }, member);
    await convertMemories(prisma, "apply");
    await store.commit({ ...ABOUT_YOU, content: "- Later fact\n\nCurrent prose" }, member);
    await convertMemories(prisma, "apply");
    await store.commit({ ...ABOUT_YOU, content: "Edited after conversion" }, member);
    await prisma.memory.deleteMany({ where: { userId: member.userId, text: "Later fact" } });
    const history = (documentId: string) =>
      prisma.memoryRevision.findMany({
        where: { documentId },
        orderBy: { revision: "asc" },
        select: { content: true, revision: true },
      });
    const before = await history(untouched.id);
    expect(await history(original.id)).toHaveLength(6);
    await purgeConvertedRevisions(prisma);
    expect(await history(original.id)).toEqual([
      { revision: 5, content: "\nCurrent prose" },
      { revision: 6, content: "Edited after conversion" },
    ]);
    expect(await history(untouched.id)).toEqual(before);
    expect(await store.read(ABOUT_YOU, member)).toMatchObject({
      documents: [{ content: "Edited after conversion" }],
      memories: [{ text: "First fact" }],
    });
    expect(await purgeConvertedRevisions(prisma)).toEqual({ purgedRevisions: 0 });
  });

  it("preserves an append that read the document before conversion committed", async () => {
    const target = { scope: "bot", botId: "other", path: "MEMORY.md" } as const;
    await store.commit({ ...target, content: "- Original" }, context);
    let convert = true;
    const writer = new MarkdownMemoryStore(
      prisma.$extends({
        query: {
          memoryDocument: {
            async findFirst({ args, query }) {
              const doc = await query(args);
              if (convert) {
                convert = false;
                await Promise.all([
                  convertMemories(prisma, "apply"),
                  store.save(
                    { ...target, text: "Original", sourceMessageId: null, sourceThreadId: null },
                    context,
                  ),
                ]);
              }
              return doc;
            },
          },
        },
      }) as PrismaClient,
    );
    await writer.commit({ ...target, content: "Later prose", mode: "append" }, context);
    expect(await store.read(target, context)).toMatchObject({
      documents: [{ content: "Later prose", revision: 3 }],
      memories: [{ text: "Original" }],
    });
  });
});
