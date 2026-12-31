// @vitest-environment jsdom
import { ORPCError } from "@orpc/client";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
}));
const rpc = vi.hoisted(() => ({ threads: { send: vi.fn() } }));
vi.mock("../../lib/rpc", () => ({ rpc }));

import { setDebugMode } from "../../lib/debug-mode";
import { useThreadSend } from "./use-thread-send";

const UNSENT = "Argh, your message didn't send";
const setSendError = vi.fn();
const refreshThread = vi.fn();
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
      rewindArtifacts: [],
      setSendError,
    },
    showLatest: () => undefined,
    flushPendingBrowserNotifications: () => undefined,
  } as unknown as Parameters<typeof useThreadSend>[0]);
  return null;
}

async function send() {
  let delivered: boolean | undefined;
  await act(async () => {
    delivered = await latest.sendMessage("hello");
  });
  return delivered;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setSendError.mockClear();
  refreshThread.mockReset();
  rpc.threads.send.mockReset();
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
