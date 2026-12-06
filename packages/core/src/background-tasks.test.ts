import type { BackgroundTask } from "@tangow/contracts";
import { describe, expect, it } from "vitest";
import { backgroundTaskCount, backgroundTasksByMessage } from "./background-tasks.js";

const task = (runId: string, parentRunId: string): BackgroundTask => ({
  runId,
  label: runId,
  createdAt: "2026-12-06T10:00:00.000Z",
  parentRunId,
});

describe("backgroundTasksByMessage", () => {
  const messages = [
    { id: "m1", role: "bot", runId: "r1" },
    { id: "m2", role: "user" },
    { id: "m3", role: "bot", runId: "r1" },
    { id: "m4", role: "bot", runId: "r2" },
  ];

  it("hangs each task under the last bot message of its parent run, in list order", () => {
    const byMessage = backgroundTasksByMessage(
      [task("a", "r1"), task("b", "r2"), task("c", "r1")],
      messages,
    );
    expect([...byMessage].map(([id, tasks]) => [id, tasks.map((t) => t.runId)])).toEqual([
      ["m3", ["a", "c"]],
      ["m4", ["b"]],
    ]);
  });

  it("leaves out a task whose parent message is not displayed", () => {
    expect(backgroundTasksByMessage([task("a", "gone")], messages).size).toBe(0);
  });
});

describe("backgroundTaskCount", () => {
  it("caps the ring's digit at 9+", () => {
    expect([1, 9, 10, 20].map(backgroundTaskCount)).toEqual(["1", "9", "9+", "9+"]);
  });
});
