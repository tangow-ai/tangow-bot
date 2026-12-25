import type { ProductEvent } from "@tangow/contracts";
import { applyEntryEvent } from "@tangow/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileSnapshot } from "./api";
import { startThreadPoll, threadRefreshDelayMs } from "./refresh";

describe("thread refresh cadence", () => {
  it("polls active work quickly and idle chats quietly", () => {
    expect(threadRefreshDelayMs("running")).toBe(1_500);
    expect(threadRefreshDelayMs("waiting_input")).toBe(5_000);
    expect(threadRefreshDelayMs(undefined)).toBe(5_000);
  });
});

const snapshot = (patch: Partial<MobileSnapshot> = {}): MobileSnapshot => ({
  threadId: "thread-1",
  cursor: 10,
  entries: [],
  olderCursor: null,
  layer: new Map(),
  run: null,
  ...patch,
});
const run = { id: "run-1", status: "running", createdAt: "2026-12-25T09:00:00.000Z" };
const written = (authorId: string) =>
  ({
    id: "entry-1",
    seq: 1,
    parentId: null,
    ts: "2026-12-25T09:00:00.000Z",
    type: "user.message",
    payload: { blocks: [], source: "app", authorId },
  }) as unknown as MobileSnapshot["entries"][number];
const cancelled = { status: "cancelled", usage: { inputTokens: 1, outputTokens: 1 } };
const ending = (type: string, payload: object) => ({
  id: `entry-${type}`,
  seq: 2,
  parentId: "entry-1",
  ts: "2026-12-25T09:01:00.000Z",
  type,
  botId: "bot-1",
  runId: "run-1",
  payload,
});
/** What the stream brings when entries join the thread, through the reducer the chat uses. */
const appended = (snap: MobileSnapshot, entries: object[]) =>
  applyEntryEvent(snap, {
    type: "session.entry.appended",
    seq: 11,
    payload: { entries },
  } as unknown as ProductEvent);

function poll(snap: MobileSnapshot | null, open: { runId: string }[] = []) {
  const state = { snap, open, showing: true, pageReadAt: Date.now() };
  const readHead = vi.fn(async () => ({ threadId: "thread-1", cursor: 10 }));
  const readPage = vi.fn(async () => {
    state.pageReadAt = Date.now();
  });
  const stop = startThreadPoll({
    delayMs: 5_000,
    showing: () => state.showing,
    held: () => ({ snap: state.snap, open: state.open }),
    pageReadAt: () => state.pageReadAt,
    readHead,
    readPage,
  });
  return { state, readHead, readPage, stop };
}

describe("thread poll", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("reads a quiet chat's page once every 30 seconds and its head in between", async () => {
    const { readHead, readPage } = poll(snapshot());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readPage).toHaveBeenCalledTimes(2);
    expect(readHead).toHaveBeenCalledTimes(10);
  });

  it("does not read the page for what the stream brought while the head was on its way", async () => {
    const { state, readHead, readPage } = poll(snapshot());
    readHead.mockImplementation(async () => {
      state.snap = snapshot({ cursor: 14 });
      return { threadId: "thread-1", cursor: 14 };
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readHead).toHaveBeenCalledTimes(1);
    expect(readPage).not.toHaveBeenCalled();
  });

  it.each<[string, MobileSnapshot | null, { runId: string }[]]>([
    ["nothing is held", null, []],
    ["another chat is still held", snapshot({ threadId: "thread-0", cursor: 99 }), []],
    ["the stream missed something", snapshot({ cursor: 9 }), []],
    [
      "a run is only known from its event",
      snapshot({ run: { id: "run-1", status: "running" } }),
      [],
    ],
    ["a working run now waits on its card", snapshot({ run }), [{ runId: "run-1" }]],
    [
      "someone new wrote in the group",
      snapshot({ people: [{ userId: "ana", name: "Ana", image: null }], entries: [written("bo")] }),
      [],
    ],
  ])("reads the page when %s", async (_, snap, open) => {
    const { readPage } = poll(snap, open);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["stopped", [ending("run.finished", cancelled)]],
    [
      "stopped before it started",
      [
        ending("run.recap", {
          version: 1,
          sessionId: "session-1",
          outcome: cancelled,
          recap: { state: "missing", reason: "interrupted" },
        }),
      ],
    ],
    ["a routine and stopped", [ending("routine.finished", { ...cancelled, result: "" })]],
    [
      "stopped by a clear",
      [
        ending("run.finished", cancelled),
        {
          id: "entry-clear",
          seq: 3,
          parentId: null,
          ts: "2026-12-25T09:01:00.000Z",
          type: "clear",
          payload: {},
        },
      ],
    ],
  ])("reads the page when a held run was %s on another device", async (_, entries) => {
    for (const status of ["running", "waiting_input"]) {
      const { state, readHead, readPage, stop } = poll(snapshot({ run: { ...run, status } }));
      state.snap = appended(state.snap as MobileSnapshot, entries);
      expect(state.snap.entries).toHaveLength(entries.length);
      readHead.mockResolvedValue({ threadId: "thread-1", cursor: 11 });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(readPage).toHaveBeenCalledTimes(1);
      stop();
    }
  });

  it("stays quiet on a chat whose last run failed", async () => {
    const failed = { ...run, status: "failed" };
    const { state, readPage } = poll(snapshot({ run: failed }));
    state.snap = appended(state.snap as MobileSnapshot, [
      ending("run.finished", { ...cancelled, status: "failed", error: "No credit left" }),
    ]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(state.snap.entries).toHaveLength(1);
    expect(readPage).not.toHaveBeenCalled();
  });

  it("reads the page at every check while the head cannot be read", async () => {
    const { readHead, readPage } = poll(snapshot());
    readHead.mockRejectedValue(new Error("rpc threads/head failed"));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(readPage).toHaveBeenCalledTimes(3);
  });

  it("leaves a chat alone that stopped showing its latest page, even while the head was read", async () => {
    const { state, readHead, readPage } = poll(snapshot({ cursor: 9 }));
    readHead.mockImplementation(async () => {
      state.showing = false;
      return { threadId: "thread-1", cursor: 10 };
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(readHead).toHaveBeenCalledTimes(1);
    expect(readPage).not.toHaveBeenCalled();
  });
});
