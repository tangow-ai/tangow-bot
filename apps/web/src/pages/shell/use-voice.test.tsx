// @vitest-environment jsdom
import type { ThreadView } from "@tangow/core";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TangowDesktop } from "../../lib/desktop";
import type { openLiveVoice } from "../../lib/live-voice";
import type { Roster } from "./use-roster";

type Opened = Parameters<typeof openLiveVoice>[0];
const live = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn(), setMicrophone: vi.fn() }));
const speaker = vi.hoisted(() => ({
  subscribe: () => () => undefined,
  speak: vi.fn(async () => undefined),
  stop: vi.fn(),
}));
const dictation = vi.hoisted(() => ({ stop: vi.fn() }));
const status = vi.hoisted(() => vi.fn());
vi.mock("../../lib/live-voice", () => ({ openLiveVoice: live.open }));
vi.mock("../../lib/dictation", () => ({ dictation }));
vi.mock("../../lib/tts", () => ({ speaker }));
vi.mock("../../lib/rpc", () => ({ rpc: { voice: { status } } }));

import { useVoice } from "./use-voice";

const OWN = { id: "A", isOwner: true, isShared: false, autoSpeak: true };
type Props = {
  active: typeof OWN;
  inGroup: boolean;
  hidden: boolean;
  replies: string[];
  waitingOn?: "secret" | "text" | "missing" | "another run" | "nothing";
};
let props: Props;
let voice: ReturnType<typeof useVoice>;
let root: Root;

function Probe({ active, inGroup, hidden, replies, waitingOn }: Props) {
  const card = { kind: "ask", input: waitingOn, status: "pending" };
  voice = useVoice({
    roster: { active, activeBotId: { current: active.id }, inGroup } as unknown as Roster,
    snapshot: {
      botId: active.id,
      run: waitingOn
        ? {
            id: waitingOn === "another run" ? "other" : "run",
            status: waitingOn === "nothing" ? "running" : "waiting_input",
          }
        : null,
    } as never,
    view: {
      rows: [
        ...replies.map((text) => ({
          item: { kind: "message", role: "bot", id: text, blocks: [{ kind: "text", text }] },
        })),
        ...(waitingOn && !["missing", "nothing"].includes(waitingOn)
          ? [{ item: { kind: "effect", id: "card", card } }]
          : []),
      ],
      waiting: waitingOn && waitingOn !== "nothing" ? { runId: "run", itemId: "card" } : null,
    } as unknown as ThreadView,
    setPanel: () => undefined,
    hidden,
  });
  return null;
}

async function show(change: Partial<Props> = {}) {
  props = { ...props, ...change };
  await act(async () => root.render(createElement(Probe, props)));
}

async function start() {
  const onRefused = vi.fn();
  await act(async () => voice.openLive(onRefused));
  const opened: Opened = live.open.mock.lastCall?.[0];
  return { opened, onRefused };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  props = { active: OWN, inGroup: false, hidden: false, replies: ["Hello."] };
  status.mockResolvedValue({ live: true });
  live.open.mockReset().mockReturnValue(live);
  live.close.mockReset();
  live.setMicrophone.mockReset();
  speaker.speak.mockClear();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("voice mode", () => {
  it.each([
    ["your own private bot", {}, true, true],
    ["a server without live voice", {}, false, false],
    ["a group", { inGroup: true }, true, false],
    ["a bot shared with you", { active: { ...OWN, isOwner: false } }, true, false],
    ["a bot you share", { active: { ...OWN, isShared: true } }, true, false],
  ])("is offered or not on %s", async (_where, change, serverLive, offered) => {
    status.mockResolvedValue({ live: serverLive });
    await show(change);
    expect(voice.canOpenLive).toBe(offered);
  });

  it("is not offered while the conversation is hidden", async () => {
    await show({ hidden: true });
    expect(voice.canOpenLive).toBe(false);
    await show({ hidden: false });
    expect(voice.canOpenLive).toBe(true);
  });

  it("opens on the bot shown and closes when asked", async () => {
    await show();
    const { opened } = await start();
    expect(opened.botId).toBe("A");
    expect(voice.mode).toEqual({ kind: "live", phase: "opening" });
    await act(async () => opened.onReady());
    expect(voice.mode).toEqual({ kind: "live", phase: "on" });
    await act(async () => voice.close());
    expect(live.close).toHaveBeenCalled();
    expect(voice.mode).toEqual({ kind: "off" });
  });

  it("cancels dictation and stops reading aloud before it opens the microphone", async () => {
    await show();
    dictation.stop.mockClear();
    speaker.stop.mockClear();
    live.open.mockImplementation(() => {
      expect(dictation.stop).toHaveBeenCalledWith("cancel");
      expect(speaker.stop).toHaveBeenCalled();
      return live;
    });
    await start();
    expect(live.open).toHaveBeenCalledOnce();
  });

  it("goes off when another bot opens", async () => {
    await show();
    await start();
    expect(live.close).not.toHaveBeenCalled();
    await show({ active: { ...OWN, id: "B" } });
    expect(live.close).toHaveBeenCalled();
    expect(voice.mode).toEqual({ kind: "off" });
  });

  it("pauses while the conversation is hidden, and waits to be resumed", async () => {
    await show();
    await start();
    await show({ hidden: true });
    expect(live.close).toHaveBeenCalled();
    await start();
    expect(live.open).toHaveBeenCalledOnce();
    await show({ hidden: false });
    expect(voice.live?.phase).toBe("paused");
    expect(live.open).toHaveBeenCalledOnce();
    await start();
    expect(voice.live?.phase).toBe("opening");
    expect(live.open).toHaveBeenCalledTimes(2);
  });

  it.each([
    [undefined, true],
    ["secret", false],
  ] as const)("resumes unmuted, but closed on a wait (%s)", async (waitingOn, microphoneOpen) => {
    await show({ waitingOn });
    const { opened } = await start();
    await act(async () => voice.live?.toggleMicrophone());
    await act(async () => opened.onEnd({ reason: "lost" }));
    live.setMicrophone.mockClear();
    await start();
    expect(live.setMicrophone).toHaveBeenLastCalledWith(microphoneOpen);
  });

  describe("in the desktop app", () => {
    const listeners = new Set<() => void>();
    const hideWindow = () =>
      act(async () => {
        for (const listener of listeners) listener();
      });

    beforeEach(() => {
      listeners.clear();
      window.tangowDesktop = {
        window: {
          onHidden: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      } as unknown as TangowDesktop;
    });
    afterEach(() => {
      delete window.tangowDesktop;
    });

    it.each(["opening", "on"])("pauses when the window is hidden (%s)", async (phase) => {
      await show();
      const { opened } = await start();
      if (phase === "on") await act(async () => opened.onReady());
      await hideWindow();
      expect(live.close).toHaveBeenCalledOnce();
      expect(voice.live?.phase).toBe("paused");
      await hideWindow();
      expect(live.close).toHaveBeenCalledOnce();
    });

    it("stays off when the window is hidden", async () => {
      await show();
      await hideWindow();
      expect(voice.mode).toEqual({ kind: "off" });
      await start();
      await act(async () => voice.close());
      await hideWindow();
      expect(voice.mode).toEqual({ kind: "off" });
    });

    it("opens on a desktop that does not tell when its window is hidden", async () => {
      window.tangowDesktop = { window: {} } as unknown as TangowDesktop;
      await show();
      await start();
      expect(voice.live?.phase).toBe("opening");
    });
  });

  it.each([
    ["gives focus back to the composer when it ends", false],
    ["leaves focus alone when it ends under a cover", true],
  ])("%s", async (_what, covered) => {
    await show();
    await start();
    const focus = vi.fn();
    voice.composerFocusRef.current = { focus };
    await show({ hidden: covered });
    await act(async () => voice.close());
    expect(voice.mode).toEqual({ kind: "off" });
    expect(focus).toHaveBeenCalledTimes(covered ? 0 : 1);
  });

  it("closes the microphone when the shell goes away", async () => {
    await show();
    await start();
    await act(async () => root.render(null));
    expect(live.close).toHaveBeenCalled();
  });

  it("pauses when the session is lost, with nothing to explain", async () => {
    await show();
    const { opened, onRefused } = await start();
    await act(async () => opened.onEnd({ reason: "lost" }));
    expect(voice.live?.phase).toBe("paused");
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("goes off with the browser's message when the microphone is refused at once", async () => {
    await show();
    live.open.mockImplementation(({ onEnd }: Opened) => {
      onEnd({ reason: "microphone", message: "Permission denied" });
      return live;
    });
    const { onRefused } = await start();
    expect(voice.mode).toEqual({ kind: "off" });
    expect(onRefused).toHaveBeenCalledExactlyOnceWith("Permission denied");
    await show({ hidden: true });
    expect(voice.mode).toEqual({ kind: "off" });
  });

  it("closes and reopens the microphone, and opens the next voice unmuted", async () => {
    await show();
    await start();
    await act(async () => voice.live?.toggleMicrophone());
    expect(live.setMicrophone).toHaveBeenLastCalledWith(false);
    expect(voice.live?.microphone).toBe("muted");
    await act(async () => voice.live?.toggleMicrophone());
    expect(live.setMicrophone).toHaveBeenLastCalledWith(true);
    await act(async () => voice.live?.toggleMicrophone());
    await act(async () => voice.close());
    await start();
    expect(live.setMicrophone).toHaveBeenLastCalledWith(true);
  });

  it.each([
    ["a secret", "secret", "held"],
    ["a card not shown yet", "missing", "held"],
    ["something other than the card shown", "another run", "held"],
    ["a plain answer", "text", "open"],
    ["nothing", "nothing", "open"],
  ] as const)("while a run waits on %s", async (_what, waitingOn, microphone) => {
    await show();
    await start();
    await show({ waitingOn });
    expect(voice.live?.microphone).toBe(microphone);
    expect(live.setMicrophone).toHaveBeenLastCalledWith(microphone === "open");
  });

  it.each([
    [false, "open"],
    [true, "muted"],
  ])("gives the microphone back as it was left (muted: %s)", async (muted, microphone) => {
    await show();
    await start();
    if (muted) await act(async () => voice.live?.toggleMicrophone());
    await show({ waitingOn: "secret" });
    await act(async () => voice.live?.toggleMicrophone());
    expect(live.setMicrophone).toHaveBeenLastCalledWith(false);
    await show({ waitingOn: undefined });
    expect(voice.live?.microphone).toBe(microphone);
    expect(live.setMicrophone).toHaveBeenLastCalledWith(!muted);
  });

  it("leaves a call alone after a microphone refused at once", async () => {
    await show();
    live.open.mockImplementation(({ onEnd }: Opened) => {
      onEnd({ reason: "microphone", message: "Permission denied" });
      return live;
    });
    await start();
    await act(async () => voice.openCall());
    await show({ hidden: true });
    expect(voice.mode).toEqual({ kind: "call" });
  });

  it("does not read replies aloud over the voice", async () => {
    await show();
    await start();
    await show({ replies: ["Hello.", "During."] });
    expect(speaker.speak).not.toHaveBeenCalled();
    await act(async () => voice.close());
    await show({ replies: ["Hello.", "During.", "After."] });
    expect(speaker.speak).toHaveBeenCalledExactlyOnceWith("After.", expect.anything());
  });
});
