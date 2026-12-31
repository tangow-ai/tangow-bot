import { expect, it, onTestFinished, vi } from "vitest";
import { nightPi } from "./night-pi.js";
import { nightGoal, nightTools } from "./night-tools.js";
import { startWireFixture } from "./pi-sdk-proof-support.js";

it("stops Pi before executing the proposed edit when recording the model response fails", async () => {
  const wire = await startWireFixture({
    protocol: "openai-completions",
    steps: [
      () => ({
        type: "message",
        blocks: [
          {
            type: "tool",
            id: "edit",
            name: "remember",
            arguments: { content: "Use indigo.", about: "bot", because: "first" },
          },
        ],
      }),
    ],
  });
  onTestFinished(() => wire.close());
  const executeTool = vi.fn();
  await expect(
    nightPi(
      {
        runId: "night",
        botId: "bot",
        threadId: "thread",
        prompt: "Use indigo.",
        instructions: nightGoal,
        tools: nightTools,
        executeTool,
        history: [],
        model: {
          provider: "openai-compatible",
          id: "proof-model",
          baseUrl: wire.baseUrl,
          apiKey: "fixture",
        },
      },
      AbortSignal.timeout(10000),
      async (event) => {
        if (event.type === "usage") throw new Error("Usage write failed");
      },
    ),
  ).rejects.toThrow("Usage write failed");
  wire.assertComplete();
  expect(executeTool).not.toHaveBeenCalled();
});

it("offers long app names within the model limit and dispatches the original tool", async () => {
  const name = `mcp__${"x".repeat(64)}__list_notes`;
  const wire = await startWireFixture({
    protocol: "openai-completions",
    steps: [
      ({ tools }) => ({
        type: "message",
        blocks: [{ type: "tool", id: "read", name: tools[0]!, arguments: {} }],
      }),
      () => ({ type: "message", blocks: [{ type: "text", text: "Done" }] }),
    ],
  });
  onTestFinished(() => wire.close());
  const executeTool = vi.fn(async () => ({}));
  await nightPi(
    {
      runId: "night",
      botId: "bot",
      threadId: "thread",
      prompt: "Read notes.",
      instructions: nightGoal,
      tools: [{ name, description: "Read notes", inputSchema: { type: "object", properties: {} } }],
      executeTool,
      history: [],
      model: {
        provider: "openai-compatible",
        id: "proof-model",
        baseUrl: wire.baseUrl,
        apiKey: "fixture",
      },
    },
    AbortSignal.timeout(10000),
    async () => {},
  );
  wire.assertComplete();
  expect(wire.requests[0]!.tools[0]!.length).toBeLessThanOrEqual(64);
  expect(executeTool).toHaveBeenCalledWith(name, {}, "read");
});
