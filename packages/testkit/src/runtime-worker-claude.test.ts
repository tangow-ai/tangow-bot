import { fileURLToPath } from "node:url";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { latestCard } from "./index.js";
import { startWorkerRun } from "./worker-run-fixture.js";

beforeEach(() => {
  const bin = fileURLToPath(
    new URL("../../../apps/agent-run-worker/node_modules/.bin", import.meta.url),
  );
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  onTestFinished(() => vi.unstubAllEnvs());
});

async function startClaudeRun(options: Parameters<typeof startWorkerRun>[0]) {
  const run = await startWorkerRun(options);
  onTestFinished(() => run.close());
  await run.prisma.space.update({
    where: { id: run.spaceId },
    data: { agentHarness: "claude-code" },
  });
  return run;
}

it("runs Claude Code through the space's subscription connection and delivers a native tool result", async () => {
  const run = await startClaudeRun({
    protocol: "anthropic-oauth",
    mode: "child",
    steps: [
      {
        expect(request) {
          const names = request.tools?.map((tool) => tool.function.name);
          expect(names).toContain("Bash");
          expect(names).toContain("mcp__tangow__message_user");
          expect(names).not.toContain("Agent");
        },
        response: {
          type: "tool",
          id: "toolu_work",
          name: "Bash",
          arguments: {
            command:
              'test -z "$TANGOW_WORKER_CAPABILITY$CLAUDE_CODE_OAUTH_TOKEN" && printf fixture-result',
          },
        },
      },
      {
        expect(request) {
          expect(JSON.stringify(request.messages.at(-1))).toContain("fixture-result");
        },
        response: {
          type: "tool",
          id: "toolu_say",
          name: "message_user",
          arguments: { message: "Delivered." },
        },
      },
      { expect() {}, response: { type: "text", text: "" } },
    ],
  });
  const runId = await run.send("Check the output.");
  await run.continueRun(runId);
  const completed = await run.prisma.run.findUniqueOrThrow({ where: { id: runId } });

  run.model.assertComplete();
  expect(completed.error).toBeNull();
  const entries = await run.runEntries(runId);
  expect(
    entries.flatMap((e) =>
      e.type === "assistant.text" && e.payload.toPerson ? e.payload.blocks : [],
    ),
  ).toEqual([expect.objectContaining({ kind: "text", text: "Delivered." })]);
  expect(entries.flatMap((e) => (e.type === "tool.call" ? e.payload.name : []))).toContain("bash");
});

it("resumes a Claude Code question from Tangow history even after the space switches to Pi", async () => {
  const run = await startClaudeRun({
    steps: [
      {
        expect() {},
        response: {
          type: "tool",
          id: "ask",
          name: "ask_user",
          arguments: { message: "Which city?", options: ["Paris", "Lyon"] },
        },
      },
      {
        expect(req) {
          expect(req.tools?.some((t) => t.function.name === "Bash")).toBe(true);
          expect(JSON.stringify(req.messages.at(-1)?.content)).toContain("Paris");
        },
        response: {
          type: "tool",
          id: "answer",
          name: "message_user",
          arguments: { message: "Selected." },
        },
      },
      { expect() {}, response: { type: "text", text: "Done." } },
    ],
  });
  const runId = await run.send("Pick a city.");
  await run.continueRun(runId);
  const paused = await run.prisma.run.findUniqueOrThrow({ where: { id: runId } });
  expect(paused.error).toBeNull();
  expect(paused.status).toBe("waiting_input");
  await run.prisma.space.update({
    where: { id: run.spaceId },
    data: { agentHarness: "pi-native" },
  });
  const card = await latestCard(run.prisma, runId);
  await run.events.answerRunInput({
    spaceId: run.spaceId,
    threadId: run.thread.id,
    runId,
    messageId: card.id,
    answeredByUserId: run.userId,
    answer: "choice-1",
  });
  await run.continueRun(runId);
  run.model.assertComplete();
  expect((await run.prisma.run.findUniqueOrThrow({ where: { id: runId } })).status).toBe(
    "completed",
  );
});

it("attributes a delegated Tangow tool call to the Claude Code helper", async () => {
  const run = await startClaudeRun({
    steps: [
      {
        expect() {},
        response: {
          type: "tool",
          id: "delegate",
          name: "run_subagent",
          arguments: { category: "everyday", name: "Checker", task: "Check earlier work." },
        },
      },
      {
        expect() {},
        response: {
          type: "tool",
          id: "history",
          name: "search_runs",
          arguments: { query: "earlier" },
        },
      },
      { expect() {}, response: { type: "text", text: "Checked." } },
      {
        expect(request) {
          expect(JSON.stringify(request.messages.at(-1))).toContain("Checked.");
        },
        response: {
          type: "tool",
          id: "say",
          name: "message_user",
          arguments: { message: "Finished." },
        },
      },
      { expect() {}, response: { type: "text", text: "Done." } },
    ],
  });
  const runId = await run.send("Check with a helper.");
  await run.continueRun(runId);
  run.model.assertComplete();
  const helper = await run.prisma.run.findFirstOrThrow({ where: { parentRunId: runId } });
  expect(
    (await run.runEntries(helper.id)).flatMap((e) =>
      e.type === "tool.call" ? e.payload.name : [],
    ),
  ).toContain("search_runs");
});
