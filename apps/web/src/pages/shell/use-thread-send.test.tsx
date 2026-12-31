// @vitest-environment jsdom
import { ORPCError } from "@orpc/client";
import type { ComposerMention } from "@tangow/core";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
const rpc = vi.hoisted(() => ({
  threads: { send: vi.fn() },
  routines: { testRun: vi.fn() },
}));
vi.mock("../../lib/rpc", () => ({ rpc }));

import { setDebugMode } from "../../lib/debug-mode";
import { useThreadSend } from "./use-thread-send";

const UNSENT = "Argh, your message didn't send";
const setSendError = vi.fn();
const refreshThread = vi.fn();
let rewindArtifacts: { id: string; name: string }[] = [];
let latest: ReturnType<typeof useThreadSend>;
let root: Root;

function Sender() {
  latest = useThreadSend({
    roster: {
      activeBotId: { current: "bot" },
      activeGroupId: { current: undefined },
      botsRef: { current: [] },
      refreshBots: async () => undefined,
    },
    store: {
      updateSnapshot: () => undefined,
      terminalRunReceipts: { current: new Map() },
      jumpGeneration: { current: 0 },
      pinnedAroundRef: { current: null },
      leaveJumpWindow: () => undefined,
    },
    sync: { refreshThreadRef: { current: refreshThread } },
    thread: { viewRef: { current: { rows: [], waiting: null } } },
    draft: {
      pendingAttachments: [],
      setPendingAttachments: () => undefined,
      setAttachmentNotice: () => undefined,
      setReplyTarget: () => undefined,
      cancelRewind: () => undefined,
      rewindArtifacts,
      setSendError,
    },
    showLatest: () => undefined,
    flushPendingBrowserNotifications: () => undefined,
  } as unknown as Parameters<typeof useThreadSend>[0]);
  return null;
}

async function sendText(text: string) {
  let delivered: boolean | undefined;
  await act(async () => {
    delivered = await latest.sendMessage(text);
  });
  return delivered;
}

async function send(...mentions: ComposerMention[]) {
  let delivered: boolean | undefined;
  await act(async () => {
    delivered = await latest.sendMessage("hello", mentions);
  });
  return delivered;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setSendError.mockClear();
  refreshThread.mockReset();
  rpc.threads.send.mockReset();
  rpc.routines.testRun.mockReset();
  rewindArtifacts = [];
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Sender)));
});

afterEach(() => {
  act(() => root.unmount());
  setDebugMode(false);
  vi.unstubAllGlobals();
});

it("reports a message that did not leave without the technical text", async () => {
  rpc.threads.send.mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await send()).toBe(false);
  expect(setSendError).toHaveBeenLastCalledWith(UNSENT);
});

it("adds the technical text in debug mode", async () => {
  setDebugMode(true);
  rpc.threads.send.mockRejectedValue(new TypeError("Failed to fetch"));
  await send();
  expect(setSendError).toHaveBeenLastCalledWith(`${UNSENT} (Failed to fetch)`);
});

it("keeps the reason the server wrote for a refusal it explains", async () => {
  rpc.threads.send.mockRejectedValue(
    new ORPCError("BAD_REQUEST", { message: "Connect a model to start a run." }),
  );
  expect(await send()).toBe(false);
  expect(setSendError).toHaveBeenLastCalledWith("Connect a model to start a run.");
});

it("does not call a delivered message unsent when the refresh after it fails", async () => {
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  refreshThread.mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await send()).toBe(true);
  expect(setSendError).toHaveBeenLastCalledWith(null);
});

it("does not start a mentioned routine again when its message is sent again", async () => {
  const report: ComposerMention = { kind: "routine", id: "report", name: "Report" };
  rpc.threads.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await send(report);
  await send(report);
  await send(report);
  const [first, retry, next] = rpc.routines.testRun.mock.calls.map(([run]) => run.clientNonce);
  expect(retry).toBe(first);
  expect(next).not.toBe(first);
});

it("sends an edited message's photos again once its old version is gone", async () => {
  rewindArtifacts = [{ id: "photo", name: "photo.png" }];
  act(() => root.render(createElement(Sender)));
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await send();
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ artifactIds: ["photo"] }),
    expect.anything(),
  );
});

it("gives up on a connection that hangs without failing", async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  rpc.threads.send.mockImplementation(
    (_message: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        deadline.abort(new DOMException("signal timed out", "TimeoutError"));
      }),
  );
  expect(await send()).toBe(false);
  expect(setSendError).toHaveBeenLastCalledWith(UNSENT);
  timeout.mockRestore();
});

it("does not post a message twice when it is sent again without an answer", async () => {
  rpc.threads.send.mockRejectedValueOnce(new DOMException("signal timed out", "TimeoutError"));
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await sendText("hello");
  await sendText("hello");
  await sendText("hello");
  const [first, retry, next] = rpc.threads.send.mock.calls.map(([message]) => message.clientNonce);
  expect(retry).toBe(first);
  expect(next).not.toBe(first);
});

it("posts a message changed after a failure as a new one", async () => {
  rpc.threads.send.mockRejectedValueOnce(new DOMException("signal timed out", "TimeoutError"));
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await sendText("hello");
  await sendText("hello there");
  const [first, changed] = rpc.threads.send.mock.calls.map(([message]) => message.clientNonce);
  expect(changed).not.toBe(first);
});
