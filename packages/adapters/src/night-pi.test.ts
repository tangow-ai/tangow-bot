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
