import { E2BSandboxEmulator } from "@tangow/adapters";
import { expect, it, onTestFinished, vi } from "vitest";
import { startWorkerRun } from "./worker-run-fixture.js";

async function botWith(computerScope: "team" | "dedicated") {
  const sandbox = new E2BSandboxEmulator();
  const provision = vi.spyOn(sandbox, "provision");
  const answered = vi.fn();
  const run = await startWorkerRun({
    steps: [],
    computerScope,
    sandbox,
    runtime: () => ({
      describe: () => ({
        id: "fixture",
        contractVersion: "1",
        adapterVersion: "0",
        capabilities: { scripted: false, streaming: false },
      }),
      abort: async () => {},
      async *run() {
        answered();
        yield { type: "done" };
      },
    }),
  });
  onTestFinished(() => run.close());
  return { run, sandbox, provision, answered };
}

/** A run that reached a computer someone else is already starting, and how that start ends. */
async function runDuringStart(computerScope: "team" | "dedicated") {
  const bot = await botWith(computerScope);
  const { run, sandbox, provision } = bot;
  const start = E2BSandboxEmulator.prototype.provision.bind(sandbox);
  let end!: (error?: Error) => void;
  const starting = new Promise<void>((resolve, reject) => {
    end = (error) => (error ? reject(error) : resolve());
  });
  provision.mockImplementationOnce((...args) => starting.then(() => start(...args)));
  const started = run.startComputer().then(
    () => "started",
    () => "failed",
  );
  await vi.waitFor(() => expect(provision).toHaveBeenCalledOnce());
  const runId = await run.send("Check my list.");
  const looks = vi.spyOn(run.prisma.computer, "findUniqueOrThrow");
  const ended = run.continueRun(runId);
  // A run that waits keeps looking; one that gives up stops after its first looks.
  await vi.waitFor(() => expect(looks.mock.calls.length).toBeGreaterThan(4), 5_000);
  return { ...bot, runId, ended, end, started };
}

it.each(["team", "dedicated"] as const)(
  "waits for a %s computer someone else is starting, in the same attempt",
  async (scope) => {
    const { run, runId, ended, end, started, answered } = await runDuringStart(scope);
    expect(answered).not.toHaveBeenCalled();
    end();
    expect(await started).toBe("started");
    await ended;

    expect(answered).toHaveBeenCalledOnce();
    expect(await run.prisma.attempt.findMany({ where: { runId } })).toMatchObject([
      { status: "completed", error: null },
    ]);
  },
);

it("starts the computer itself when the start it waited for fails", async () => {
  const { run, runId, ended, end, started, answered } = await runDuringStart("dedicated");
  end(new Error("The provider is down"));
  expect(await started).toBe("failed");
  await ended;

  expect(answered).toHaveBeenCalledOnce();
  expect(await run.prisma.attempt.count({ where: { runId } })).toBe(1);
});
