import type { AgentRunRequest } from "@tangow/adapter-kit";
import { expect, it, onTestFinished } from "vitest";
import { startWorkerRun } from "./worker-run-fixture.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const photo = (name: string, bytes: Uint8Array = png) => ({
  name: `${name}.png`,
  mimeType: "image/png" as const,
  bytes,
});

/** A bot on a model that sees images, and what its runtime is given for each message. */
async function photoRun(options: { maxImagesPerPrompt?: number } = {}) {
  let during: (() => Promise<unknown>) | undefined;
  let request: AgentRunRequest | undefined;
  const run = await startWorkerRun({
    steps: [],
    ...(options.maxImagesPerPrompt ? options : { protocol: "anthropic" as const }),
    runtime: () => ({
      describe: () => ({
        id: "fixture",
        contractVersion: "1",
        adapterVersion: "0",
        capabilities: { scripted: false, streaming: false },
      }),
      abort: async () => {},
      async *run(given) {
        request = given;
        await during?.();
        yield { type: "done", text: "Seen." };
      },
    }),
  });
  onTestFinished(() => run.close());
  const start = async (runId: string, meanwhile?: () => Promise<unknown>) => {
    during = meanwhile;
    request = undefined;
    await run.continueRun(runId);
    expect(await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
      status: "completed",
      error: null,
    });
    const { prompt, currentTurnImages = [] } = request!;
    return { prompt, images: currentTurnImages.map((image) => image.name) };
  };
  return { ...run, start };
}

it("shows the last four photos of the last five messages, oldest first, and says so", async () => {
  const run = await photoRun();
  for (const name of ["a", "b", "c", "d", "e"])
    await run.start(await run.send("Look.", photo(name)));

  const { prompt, images } = await run.start(await run.send("Which is best?"));
  expect(images).toEqual(["b.png", "c.png", "d.png", "e.png"]);
  expect(prompt).toContain(
    "The first 4 images attached here were already sent in this conversation, oldest first: b.png, c.png, d.png, e.png.",
  );
  expect((await run.start(await run.send("Sure?"))).images).toHaveLength(4);
  expect((await run.start(await run.send("Really?"))).images).toEqual(["c.png", "d.png", "e.png"]);

  const next = await run.start(await run.send("And this one?", photo("f")));
  expect(next.images).toEqual(["d.png", "e.png", "f.png"]);
  expect(next.prompt).toContain("The first 2 images attached here were already sent");
});

it("sends no earlier photo to a connection that limits images", async () => {
  const run = await photoRun({ maxImagesPerPrompt: 2 });
  expect((await run.start(await run.send("Look.", photo("a")))).images).toEqual(["a.png"]);
  const { prompt, images } = await run.start(await run.send("Which is best?"));
  expect(images).toEqual([]);
  expect(prompt).not.toContain("already sent in this conversation");
});

it("leaves a photo the run is still to be given out of the earlier ones", async () => {
  const run = await photoRun();
  const first = await run.send("Look at my wall.");
  expect(await run.send("Here it is.", photo("a"))).toBe(first);
  const { prompt, images } = await run.start(first, async () => {
    await run.send("Another angle.", photo("b"));
    await run.send("Which is best?", photo("c"));
  });
  expect(images).toEqual([]);
  expect(prompt).not.toContain("already sent in this conversation");

  const followUp = await run.prisma.run.findFirstOrThrow({ where: { trigger: "follow_up" } });
  expect((await run.start(followUp.id)).images).toEqual([]);
});

it("leaves out an earlier photo that is not an image", async () => {
  const run = await photoRun();
  await run.start(await run.send("Look.", photo("a")));
  const bad = await run.start(
    await run.send("And this?", photo("bad", Buffer.from("not an image"))),
  );
  expect(bad.images).toEqual(["a.png"]);
  expect(bad.prompt).toContain("do not guess its contents");

  const { prompt, images } = await run.start(await run.send("Which is best?"));
  expect(images).toEqual(["a.png"]);
  expect(prompt).toContain(
    "The first image attached here was already sent in this conversation: a.png.",
  );
});

it("counts only the person's own messages in a group", async () => {
  const run = await photoRun();
  await run.start(await run.send("Look.", photo("mine")));
  for (let i = 0; i < 5; i++) {
    const { sourceMessageId } = await run.prisma.run.findUniqueOrThrow({
      where: { id: await run.send("Mine too.", photo("theirs")) },
    });
    await run.start((await run.prisma.run.findFirstOrThrow({ where: { sourceMessageId } })).id);
    const entry = await run.prisma.sessionEntry.findUniqueOrThrow({
      where: { id: sourceMessageId! },
    });
    await run.prisma.sessionEntry.update({
      where: { id: entry.id },
      data: { payload: { ...(entry.payload as object), authorId: "someone-else" } },
    });
  }
  expect((await run.start(await run.send("Which is best?"))).images).toEqual(["mine.png"]);
});

it("leaves room for the photos the run is still to be given", async () => {
  const run = await photoRun();
  for (const name of ["a", "b", "c"]) await run.start(await run.send("Look.", photo(name)));
  const next = await run.send("Which is best?");
  for (const name of ["d", "e"]) expect(await run.send("Or this?", photo(name))).toBe(next);
  expect((await run.start(next)).images).toEqual(["b.png", "c.png"]);
});
