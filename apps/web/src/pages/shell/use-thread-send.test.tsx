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
  artifacts: { create: vi.fn() },
}));
vi.mock("../../lib/rpc", () => ({ rpc }));

import { setDebugMode } from "../../lib/debug-mode";
import { useThreadSend } from "./use-thread-send";

const UNSENT = "Argh, your message didn't send";
const setSendError = vi.fn();
const refreshThread = vi.fn();
const onSentToBot = vi.fn();
let rewindArtifacts: { id: string; name: string }[] = [];
let pendingAttachments: { id: string; threadKey: string; file: File }[] = [];
let entries: unknown[] = [];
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
      snapshot: { entries },
      updateSnapshot: () => undefined,
      terminalRunReceipts: { current: new Map() },
      jumpGeneration: { current: 0 },
      pinnedAroundRef: { current: null },
      leaveJumpWindow: () => undefined,
    },
    sync: { refreshThreadRef: { current: refreshThread } },
    thread: { viewRef: { current: { rows: [], waiting: null } } },
    draft: {
      pendingAttachments,
      setPendingAttachments: () => undefined,
      setAttachmentNotice: () => undefined,
      setReplyTarget: () => undefined,
      cancelRewind: () => undefined,
      rewindArtifacts,
      setSendError,
    },
    showLatest: () => undefined,
    onSentToBot,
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
  onSentToBot.mockReset();
  rpc.threads.send.mockReset();
  rpc.routines.testRun.mockReset();
  rpc.artifacts.create.mockReset();
  rewindArtifacts = [];
  pendingAttachments = [];
  entries = [];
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

it("tells of a message to the bot once it is delivered, not when it fails", async () => {
  rpc.threads.send.mockRejectedValueOnce(lost());
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await send();
  expect(onSentToBot).not.toHaveBeenCalled();
  await send();
  expect(onSentToBot).toHaveBeenCalledExactlyOnceWith("bot");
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

const lost = () => new DOMException("signal timed out", "TimeoutError");
const nonces = () => rpc.threads.send.mock.calls.map(([message]) => message.clientNonce);

it("does not post a message twice when it is sent again without an answer", async () => {
  rpc.threads.send.mockRejectedValueOnce(lost());
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await sendText("hello");
  await sendText("hello");
  await sendText("hello");
  const [first, retry, next] = nonces();
  expect(retry).toBe(first);
  expect(next).not.toBe(first);
});

it("posts the same words as a new message once the thread shows the first one", async () => {
  rpc.threads.send.mockRejectedValueOnce(lost());
  rpc.threads.send.mockResolvedValue({ runId: null, taskId: null });
  await sendText("continue");
  const [first] = nonces();
  entries = [{ type: "user.message", payload: { clientNonce: first } }];
  act(() => root.render(createElement(Sender)));
  // Edited away or cleared since: the server still knows that nonce and would post nothing.
  entries = [];
  act(() => root.render(createElement(Sender)));
  await sendText("continue");
  expect(nonces()[1]).not.toBe(first);
});

it("does not call a message unsent when the thread shows it and only its answer was lost", async () => {
  let loseAnswer = () => {};
  rpc.threads.send.mockReturnValue(
    new Promise((_resolve, reject) => {
      loseAnswer = () => reject(lost());
    }),
  );
  let sent: Promise<boolean> | undefined;
  await act(async () => {
    sent = latest.sendMessage("hello");
  });
  entries = [{ type: "user.message", payload: { clientNonce: nonces()[0] } }];
  act(() => root.render(createElement(Sender)));
  await act(async () => loseAnswer());
  expect(await sent).toBe(true);
  expect(setSendError).toHaveBeenLastCalledWith(null);
});

it("posts a message changed after a failure as a new one", async () => {
  const scout: ComposerMention = { kind: "bot", id: "scout", name: "Scout" };
  rpc.threads.send.mockRejectedValue(lost());
  await send();
  await send(scout);
  await sendText("hello there");
  expect(new Set(nonces()).size).toBe(3);
});

it("tells the same file sent again from another one", async () => {
  const photo = (id: string) => ({
    id,
    threadKey: "bot",
    file: new File(["x"], `${id}.png`, { type: "image/png" }),
  });
  rpc.artifacts.create.mockImplementation(async () => ({ id: crypto.randomUUID() }));
  rpc.threads.send.mockRejectedValue(lost());
  for (const picked of ["a", "a", "b"]) {
    pendingAttachments = [photo(picked)];
    act(() => root.render(createElement(Sender)));
    await sendText("");
  }
  const [first, retry, other] = nonces();
  expect(retry).toBe(first);
  expect(other).not.toBe(first);
});

it("starts a routine again for a different message", async () => {
  const report: ComposerMention = { kind: "routine", id: "report", name: "Report" };
  rpc.threads.send.mockRejectedValue(lost());
  await send(report);
  await act(async () => {
    await latest.sendMessage("hello there", [report]);
  });
  const [first, second] = rpc.routines.testRun.mock.calls.map(([run]) => run.clientNonce);
  expect(second).not.toBe(first);
});

it("gives back a message that failed while an earlier one was settling", async () => {
  const answers: { resolve: (sent: object) => void; reject: (error: unknown) => void }[] = [];
  rpc.threads.send.mockImplementation(
    () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
  );
  let endRefresh = () => {};
  refreshThread.mockReturnValueOnce(new Promise<void>((resolve) => (endRefresh = resolve)));
  const start = async (text: string) => {
    let sent: Promise<boolean> | undefined;
    await act(async () => {
      sent = latest.sendMessage(text);
    });
    return () => sent;
  };
  await start("one");
  await act(async () => answers[0]?.resolve({}));
  await start("two");
  // The end of the first refresh frees the composer while the second message is still leaving.
  await act(async () => endRefresh());
  const third = await start("three");
  await act(async () => answers[1]?.resolve({}));
  await act(async () => answers[2]?.reject(lost()));
  expect(answers).toHaveLength(3);
  expect(await third()).toBe(false);
});

it("starts a routine asked for alone again, since no message can show it had started", async () => {
  const report: ComposerMention = { kind: "routine", id: "report", name: "Report" };
  rpc.routines.testRun.mockRejectedValueOnce(lost());
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      await latest.sendMessage("", [report]);
    });
  }
  const [first, again] = rpc.routines.testRun.mock.calls.map(([run]) => run.clientNonce);
  expect(rpc.threads.send).not.toHaveBeenCalled();
  expect(again).toBeTruthy();
  expect(again).not.toBe(first);
});
