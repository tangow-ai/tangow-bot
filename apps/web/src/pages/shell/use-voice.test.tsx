// @vitest-environment jsdom
import type { ThreadView } from "@tangow/core";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { openLiveVoice } from "../../lib/live-voice";
import type { Roster } from "./use-roster";

type Opened = Parameters<typeof openLiveVoice>[0];
const live = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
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
type Props = { active: typeof OWN; inGroup: boolean; hidden: boolean; replies: string[] };
let props: Props;
let voice: ReturnType<typeof useVoice>;
let root: Root;

function Probe({ active, inGroup, hidden, replies }: Props) {
  voice = useVoice({
    roster: { active, activeBotId: { current: active.id }, inGroup } as unknown as Roster,
    snapshot: { botId: active.id, run: null } as never,
    view: {
      rows: replies.map((text) => ({
        item: { kind: "message", role: "bot", id: text, blocks: [{ kind: "text", text }] },
      })),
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
  live.open.mockReset().mockReturnValue({ close: live.close, setMicrophone: vi.fn() });
  live.close.mockReset();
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
      return { close: live.close };
    });
    await start();
    expect(live.open).toHaveBeenCalledOnce();
  });

  it.each([
    ["another bot opens", { active: { ...OWN, id: "B" } }],
    ["the conversation is hidden", { hidden: true }],
  ])("closes the microphone when %s", async (_why, change) => {
    await show();
    await start();
    expect(live.close).not.toHaveBeenCalled();
    await show(change);
    expect(live.close).toHaveBeenCalled();
    expect(voice.mode).toEqual({ kind: "off" });
  });

  it("closes the microphone when the shell goes away", async () => {
    await show();
    await start();
    await act(async () => root.render(null));
    expect(live.close).toHaveBeenCalled();
  });

  it("goes off when the session is lost, with nothing to explain", async () => {
    await show();
    const { opened, onRefused } = await start();
    await act(async () => opened.onEnd({ reason: "lost" }));
    expect(voice.mode).toEqual({ kind: "off" });
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("goes off with the browser's message when the microphone is refused at once", async () => {
    await show();
    live.open.mockImplementation(({ onEnd }: Opened) => {
      onEnd({ reason: "microphone", message: "Permission denied" });
      return { close: live.close };
    });
    const { onRefused } = await start();
    expect(voice.mode).toEqual({ kind: "off" });
    expect(onRefused).toHaveBeenCalledExactlyOnceWith("Permission denied");
  });

  it("leaves a call alone after a microphone refused at once", async () => {
    await show();
    live.open.mockImplementation(({ onEnd }: Opened) => {
      onEnd({ reason: "microphone", message: "Permission denied" });
      return { close: live.close };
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
