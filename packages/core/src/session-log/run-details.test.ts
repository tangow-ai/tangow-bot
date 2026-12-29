import { describe, expect, it } from "vitest";
import { linkEntries } from "./fixtures/read-fixture.js";
import { runDetails } from "./run-details.js";

const run = { botId: "bot_ada", runId: "run_1" };
const started = {
  ...run,
  type: "run.started",
  payload: {
    trigger: { kind: "direct" },
    model: { provider: "emulator", id: "emulator-1" },
    effort: "medium",
  },
};
const call = (callId: string, name: string, input: string) => ({
  ...run,
  type: "tool.call",
  payload: { callId, name, input },
});
const said = (text: string) => ({
  ...run,
  type: "assistant.text",
  payload: { blocks: [{ kind: "text", text }] },
});

describe("runDetails", () => {
  it("reads the model, duration, usage and every tool call, in order across messages", () => {
    const details = runDetails(
      linkEntries("ses", [
        started,
        call("c1", "web_search", "flights"),
        {
          ...run,
          type: "tool.result",
          payload: { callId: "c1", output: "3 results", isError: false, artifactIds: [] },
        },
        said("Looking."),
        call("c2", "web_search", "hotels"),
        call("c3", "run_subagent", '{"name":"Compare prices"}'),
        {
          ...run,
          type: "run.finished",
          payload: { status: "completed", usage: { inputTokens: 12, outputTokens: 3 } },
        },
      ]),
      "run_1",
    );

    expect(details).toMatchObject({
      model: "emulator/emulator-1",
      run: {
        effort: "medium",
        status: "completed",
        durationMs: 6_000,
        usage: { inputTokens: 12, outputTokens: 3 },
      },
    });
    expect(details?.calls).toMatchObject([
      { name: "web_search", input: "flights", output: "3 results" },
      { name: "web_search", input: "hotels", output: "" },
      { name: "Compare prices" },
    ]);
  });

  it("says a run without an end is running, with the calls it made so far", () => {
    const details = runDetails(linkEntries("ses", [started, call("c1", "web_search", "flights")]));

    expect(details?.run).toMatchObject({ status: "running", durationMs: null, usage: null });
    expect(details?.calls).toHaveLength(1);
  });

  it("says nothing for a run whose start is not in the log", () => {
    expect(runDetails(linkEntries("ses", [said("Done.")]), "run_1")).toBeUndefined();
  });
});
