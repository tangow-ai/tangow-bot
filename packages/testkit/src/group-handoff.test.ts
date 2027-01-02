import { expect, it, onTestFinished } from "vitest";
import { startWorkerRun } from "./worker-run-fixture.js";

it("leaves a message sent after a handoff to a run that can answer it", async () => {
  const claimed: unknown[] = [];
  const run = await startWorkerRun({
    steps: [],
    computerScope: "none",
    runtime: () => ({
      describe: () => ({
        id: "fixture",
        contractVersion: "1",
        adapterVersion: "0",
        capabilities: { scripted: false, streaming: false },
      }),
      abort: async () => {},
      async *run(request) {
        const handoff = { confirm_name: "Second", message: "Take over." };
        expect(await request.executeTool!("handoff_to_bot", handoff, "handoff")).toMatchObject({
          ok: true,
        });
        expect(
          await prisma.chatGroupPerson.findFirstOrThrow({ where: { groupId: group.id, userId } }),
        ).toMatchObject({ unread: true });
        await send("And the train?");
        claimed.push(await request.claimSteering!([]));
        yield { type: "done" };
      },
    }),
  });
  onTestFinished(() => run.close());
  const { prisma, bot, spaceId, userId } = run;
  const second = await prisma.bot.create({
    data: { spaceId, userId, name: "Second", color: "#000000" },
  });
  const group = await prisma.chatGroup.create({
    data: {
      spaceId,
      userId,
      name: "Crew",
      members: { create: [{ botId: bot.id }, { botId: second.id }] },
      people: { create: { userId } },
    },
  });
  const thread = await prisma.thread.create({ data: { spaceId, userId, groupId: group.id } });
  const send = (text: string) =>
    run.events.sendUserMessage({
      spaceId,
      threadId: thread.id,
      botId: bot.id,
      userId,
      blocks: [{ kind: "text", text }],
      prompt: text,
      trigger: "user",
    });
  const { runId } = await send("Plan the trip.");
  await run.continueRun(runId!);
  expect(await prisma.run.findUniqueOrThrow({ where: { id: runId! } })).toMatchObject({
    status: "completed",
    error: null,
  });
  expect(claimed).toEqual([[]]);
  expect(
    await prisma.run.count({ where: { botId: bot.id, trigger: "follow_up", status: "queued" } }),
  ).toBe(1);
});
