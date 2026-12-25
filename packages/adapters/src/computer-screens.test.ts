import { describe, expect, it } from "vitest";
import {
  ComputerScreenUnavailableError,
  isComputerScreenUnavailable,
  withComputerScreenAvailability,
} from "./computer-screens.js";
import { E2BSandboxEmulator } from "./e2b-emulator.js";
import { FakeSandboxProvider } from "./fake-sandbox.js";

const writer = {
  operationId: "1",
  traceId: "1",
  spaceId: "w",
  userId: "u",
  botId: "writer",
  signal: new AbortController().signal,
};
const researcher = { ...writer, botId: "researcher" };

describe("Team Computer parallel screens", () => {
  it("gives fake Team bots distinct observations without ComputerBusyError", async () => {
    const fake = new FakeSandboxProvider();
    expect(fake.describe().capabilities.multiScreen).toBe(true);
    const computer = await fake.provision({ botId: "team-home", homePath: "/tmp/team" }, writer);

    await fake.act(
      computer,
      { actions: [{ kind: "clipboard", text: "writer-desk" }], observe: false },
      writer,
    );
    await fake.act(
      computer,
      { actions: [{ kind: "clipboard", text: "researcher-desk" }], observe: false },
      researcher,
    );

    const [writerScreen, researcherScreen] = await Promise.all([
      fake.observe(computer, writer),
      fake.observe(computer, researcher),
    ]);
    expect(writerScreen.activeWindow?.title).toBe("writer-desk");
    expect(researcherScreen.activeWindow?.title).toBe("researcher-desk");

    const writerView = await fake.connectScreen(computer, { view: "stream" }, writer);
    const researcherView = await fake.connectScreen(computer, { view: "stream" }, researcher);
    expect(writerView.url).toBe("fake://screen/fake-team-home/writer");
    expect(researcherView.url).toBe("fake://screen/fake-team-home/researcher");
    expect(writerView.url).not.toBe(researcherView.url);

    await fake.writeFile(
      computer,
      { path: "shared/note.txt", content: new TextEncoder().encode("office") },
      writer,
    );
    expect(
      new TextDecoder().decode(await fake.readFile(computer, "shared/note.txt", researcher)),
    ).toBe("office");
  });

  it("gives each member of a shared bot a desk of their own and keeps the owner's", async () => {
    const fake = new FakeSandboxProvider();
    const owner = { ...writer, botId: "notes" };
    const dana = { ...owner, memberId: "dana" };
    const computer = await fake.provision({ botId: "notes", homePath: "/tmp/notes" }, owner);
    const desk = (text: string, context: typeof owner) =>
      fake.act(computer, { actions: [{ kind: "clipboard", text }], observe: false }, context);

    await desk("owner-desk", owner);
    await desk("dana-desk", dana);

    expect((await fake.observe(computer, owner)).activeWindow?.title).toBe("owner-desk");
    expect((await fake.observe(computer, dana)).activeWindow?.title).toBe("dana-desk");
    expect((await fake.connectScreen(computer, { view: "stream" }, owner)).url).toMatch(/\/notes$/);
  });

  it("turns a graphical refusal into a tool error object", async () => {
    await expect(
      withComputerScreenAvailability(async () => {
        throw new ComputerScreenUnavailableError();
      }),
    ).resolves.toEqual({ error: expect.stringMatching(/temporarily busy/) });
    expect(isComputerScreenUnavailable(new Error("cannot allocate another screen"))).toBe(true);
  });

  it("lets Team bots use independent emulator screens concurrently", async () => {
    const emulator = new E2BSandboxEmulator();
    expect(emulator.describe().capabilities.multiScreen).toBe(true);
    const computer = await emulator.provision({ botId: "team-home", homePath: "/tmp" }, writer);
    await emulator.observe(computer, writer);
    await emulator.connectScreen(computer, { view: "stream" }, researcher);
    await expect(emulator.observe(computer, writer)).resolves.toMatchObject({
      activeWindow: expect.anything(),
    });
    await expect(emulator.observe(computer, researcher)).resolves.toMatchObject({
      activeWindow: expect.anything(),
    });
    await emulator.releaseScreen(computer, writer);
    await expect(emulator.observe(computer, researcher)).resolves.toMatchObject({
      activeWindow: expect.anything(),
    });
  });
});
