import { afterAll, beforeAll, expect, it } from "vitest";
import { querySpaceSearch } from "../../../apps/api/src/search.ts";
import type { ThreadDb } from "./thread-db.js";
import { openThreadDb } from "./thread-db.js";

const [me, other] = ["user-1", "user-2"];
let db: ThreadDb;

beforeAll(async () => {
  db = await openThreadDb();
}, 60_000);
afterAll(() => db.close());

it("finds messages only where the person may read them now", async () => {
  const say = (threadId: string) =>
    db.seedMessage({ id: threadId, threadId, blocks: [{ kind: "text", text: "Harbour log." }] });
  /** The person's own thread with a bot of someone else's. */
  const threadWith = async (id: string, visibility: "space" | "private") => {
    await db.seedThread({ id: `${id}-owner`, userId: other, botId: id });
    await db.prisma.bot.update({ where: { id }, data: { visibility } });
    await db.prisma.thread.create({
      data: { id, spaceId: "space-1", userId: me, memberBotId: id },
    });
    await say(`${id}-owner`);
    await say(id);
  };
  await db.seedThread({ id: "own", userId: me, botId: "own" });
  await say("own");
  await db.seedThread({ id: "archived", userId: me, botId: "archived" });
  await say("archived");
  await db.prisma.bot.update({ where: { id: "archived" }, data: { archivedAt: new Date() } });
  await threadWith("shared", "space");
  await threadWith("no-longer-shared", "private");
  await db.seedThread({ id: "elsewhere", spaceId: "space-2", userId: me, botId: "elsewhere" });
  await say("elsewhere");
  for (const [id, userId] of [
    ["my-group", me],
    ["their-group", other],
  ] as const) {
    await db.seedThread({ id, userId, group: { id, memberBotIds: [`${id}-bot`] } });
    await say(id);
  }

  const search = async (userId: string) =>
    (await querySpaceSearch(db.prisma, { spaceId: "space-1", userId }, "Harbour"))
      .map((hit) => hit.messageId)
      .sort();
  expect(await search(me)).toEqual(["my-group", "own", "shared"]);
  expect(await search(other)).toEqual(["no-longer-shared-owner", "shared-owner", "their-group"]);
});
