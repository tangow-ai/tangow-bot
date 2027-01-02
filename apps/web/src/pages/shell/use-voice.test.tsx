// @vitest-environment jsdom
import type { ProductEvent, Space, ThreadSnapshot } from "@tangow/contracts";
import { ThreadEntrySchema } from "@tangow/contracts";
import type { LiveVoiceEnd } from "@tangow/core";
import { threadEntriesOf } from "@tangow/core";
import { act, createElement, useMemo } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TangowDesktop } from "../../lib/desktop";
import type { openLiveVoice } from "../../lib/live-voice";
import type { ThreadState } from "../../lib/thread-events";
import { reduceThreadState } from "../../lib/thread-events";
import type { Roster } from "./use-roster";

type Opened = Parameters<typeof openLiveVoice>[0];
const live = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  setMicrophone: vi.fn(),
  setSilent: vi.fn(),
}));
const speaker = vi.hoisted(() => ({
  subscribe: () => () => undefined,
  speak: vi.fn(async () => undefined),
  stop: vi.fn(),
}));
const dictation = vi.hoisted(() => ({ stop: vi.fn() }));
const status = vi.hoisted(() => vi.fn());
const listSpaces = vi.hoisted(() => vi.fn());
vi.mock("../../lib/live-voice", () => ({ openLiveVoice: live.open }));
vi.mock("../../lib/dictation", () => ({ dictation }));
vi.mock("../../lib/tts", () => ({ speaker }));
vi.mock("../../lib/rpc", () => ({ rpc: { voice: { status }, spaces: { list: listSpaces } } }));

import { useThreadView } from "./use-thread-view";
import { useVoice } from "./use-voice";

const OWN = { id: "A", spaceId: "space", isOwner: true, isShared: false, autoSpeak: true };
type Props = {
  active: typeof OWN;
  inGroup: boolean;
  hidden: boolean;
  covered: boolean;
  away: boolean;
  afloat: Window | null;
  replies: string[];
  thread?: ThreadState;
  bots?: string[];
  pending?: ReturnType<typeof pendingCard>[];
  unread?: boolean;
};
let props: Props;
let voice: ReturnType<typeof useVoice>;
let root: Root;
const markBotRead = vi.fn(async () => undefined);
const markBotUnreadIfAway = vi.fn();
const manuallyUnread = { current: new Set<string>() };

const at = "2026-10-01T08:00:00.000Z";

function entry(seq: number, type: string, payload: object, runId?: string) {
  const parentId = seq > 0 ? `entry-${seq - 1}` : null;
  const ids = { id: `entry-${seq}`, seq, parentId, ts: at, botId: "A", runId };
  return ThreadEntrySchema.parse({ ...ids, type, payload });
}
const ask = (seq: number, runId: string, input: "secret" | "text") =>
  entry(seq, "assistant.ask", { block: { kind: "ask", text: "Which?", input } }, runId);
const approval = (seq: number, runId: string) => {
  const card = { kind: "ask", text: "Send it?", approvalEffectId: "effect" };
  const payload = { effectId: "effect", effectKind: "send", proposal: {}, card };
  return entry(seq, "effect.requested", payload, runId);
};
const answered = (seq: number, target: string) =>
  entry(seq, "card.answered", { target, answer: "" });
const stopped = (seq: number, runId: string) => {
  const usage = { inputTokens: 0, outputTokens: 0 };
  return entry(seq, "run.finished", { status: "cancelled", usage }, runId);
};

/** What a read of the thread returns, with the run it says waits on an answer. */
function read(entries: ReturnType<typeof entry>[], waitingRunId?: string): ThreadState {
  return threadEntriesOf({
    botId: "A",
    threadId: "thread",
    cursor: entries.at(-1)?.seq ?? 0,
    entries,
    olderCursor: null,
    progress: [],
    run: waitingRunId ? { id: waitingRunId, botId: "A", status: "waiting_input" } : null,
  } as unknown as ThreadSnapshot);
}

/** The thread once live events reached it. */
function follow(thread: ThreadState, ...events: Partial<ProductEvent>[]): ThreadState {
  return events.reduce<ThreadState>((held, event) => {
    const envelope = { spaceId: "space", threadId: "thread", botId: "A", createdAt: at };
    const seq = held.cursor + 1;
    const full = { payload: {}, ...event, ...envelope, id: `event-${seq}`, seq } as ProductEvent;
    return reduceThreadState(held, full)!;
  }, thread);
}
const starts = (runId: string) => ({ type: "run.started" as const, runId });
const logs = (...entries: ReturnType<typeof entry>[]) => ({
  type: "session.entry.appended" as const,
  payload: { entries },
});

const askedLive = follow(read([]), starts("run"), logs(ask(1, "run", "secret")));
const askedBeforeRead = read([ask(1, "run", "secret")], "run");

function pendingCard(input: "secret" | "text", from: { botId?: string; groupId?: string } = {}) {
  const card = { kind: "ask", text: "Which?", input, status: "pending" };
  return { botId: "A", groupId: null, card, ...from };
}

function roster(status: string, ...pending: ReturnType<typeof pendingCard>[]) {
  const bot = { id: "A", spaceId: "space", status, unread: false };
  return { spaces: [{ bots: [bot], pending }] as unknown as Space[] };
}

function Probe({
  active,
  inGroup,
  hidden,
  covered,
  away,
  afloat,
  replies,
  thread,
  bots = ["A", "B"],
  pending = [],
  unread = false,
}: Props) {
  const roster = {
    active,
    activeBotId: { current: active.id },
    inGroup,
    bots: [active],
    spaces: [{ bots: bots.map((id) => ({ ...OWN, id, unread })), pending }],
    markBotRead,
    markBotUnreadIfAway,
    manuallyUnread,
  } as unknown as Roster;
  const snapshot = useMemo(
    () =>
      thread ?? {
        ...read(
          replies.map((text, seq) => entry(seq, "bot.text", { blocks: [{ kind: "text", text }] })),
        ),
        botId: active.id,
      },
    [thread, replies, active.id],
  );
  const { view } = useThreadView(snapshot, roster);
  voice = useVoice({ roster, snapshot, view, hidden, covered, away, afloat });
  return null;
}

async function show(change: Partial<Props> = {}) {
  props = { ...props, ...change };
  await act(async () => root.render(createElement(Probe, props)));
}

async function start() {
  await act(async () => voice.openLive());
  const opened: Opened = live.open.mock.lastCall?.[0];
  return { opened };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  props = {
    active: OWN,
    inGroup: false,
    hidden: false,
    covered: false,
    away: false,
    afloat: null,
    replies: ["Hello."],
  };
  status.mockResolvedValue({ live: true });
  listSpaces.mockReset().mockResolvedValue(roster("idle"));
  live.open.mockReset().mockReturnValue(live);
  live.close.mockReset();
  live.setMicrophone.mockReset();
  live.setSilent.mockReset();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  speaker.speak.mockClear();
  markBotRead.mockClear();
  markBotUnreadIfAway.mockClear();
  manuallyUnread.current.clear();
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

  it.each([
    ["your own private bot", {}, true],
    ["a group", { inGroup: true }, false],
    ["a bot shared with you", { active: { ...OWN, isOwner: false } }, false],
    ["a bot you share", { active: { ...OWN, isShared: true } }, false],
  ])("asks for a missing service or not on %s", async (_where, change, asked) => {
    await show({ ...change, hidden: true });
    expect(voice.needsService).toBe(false);
    status.mockResolvedValue({ live: false });
    await act(async () => voice.refreshVoiceStatus());
    await show({ ...change, hidden: false });
    expect(voice.needsService).toBe(asked);
  });

  it("asks for no service while the server has not answered", async () => {
    status.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(voice.needsService).toBe(false);
  });

  it("is not offered while the conversation is hidden", async () => {
    await show({ hidden: true });
    expect(voice.canOpenLive).toBe(false);
    await show({ hidden: false });
    expect(voice.canOpenLive).toBe(true);
  });

  it("stays offered under a dialog, so focus can return to its button", async () => {
    await show({ covered: true });
    expect(voice.canOpenLive).toBe(true);
  });

  it("opens on the bot shown and closes when asked", async () => {
    await show();
    const { opened } = await start();
    expect(opened.botId).toBe("A");
    expect(voice.live).toMatchObject({ phase: "opening", resumed: false });
    await act(async () => opened.onReady());
    expect(voice.live?.phase).toBe("on");
    await act(async () => voice.live?.end());
    expect(live.close).toHaveBeenCalled();
    expect(voice.live).toBeNull();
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

  it.each([
    ["another bot", { active: { ...OWN, id: "B" } }],
    ["a group", { inGroup: true }],
    ["another page", { away: true }],
    ["a cover over its conversation", { covered: true }],
  ])("goes on, detached, on %s, and joins the header again on return", async (_where, change) => {
    await show();
    const { opened } = await start();
    await act(async () => opened.onReady());
    expect(voice.live?.detached).toBe(false);
    await show(change);
    expect(voice.live).toMatchObject({ phase: "on", detached: true, bot: { id: "A" } });
    expect(voice.canOpenLive).toBe(false);
    await show({ active: OWN, inGroup: false, away: false, covered: false });
    expect(voice.live).toMatchObject({ phase: "on", detached: false });
    expect(live.close).not.toHaveBeenCalled();
    expect(live.open).toHaveBeenCalledOnce();
  });

  it("resumes its own bot from another conversation, and stays paused when refused", async () => {
    await show();
    const { opened } = await start();
    await act(async () => opened.onEnd("lost"));
    await show({ active: { ...OWN, id: "B", spaceId: "other" } });
    await act(async () => voice.live?.resume());
    const resumed: Opened = live.open.mock.lastCall?.[0];
    expect(resumed).toMatchObject({ botId: "A", spaceId: "space" });
    await act(async () => resumed.onEnd("blocked"));
    expect(voice.live?.phase).toBe("paused");
  });

  it("goes on with a bot just created, that no space lists yet", async () => {
    await show({ bots: ["B"] });
    await start();
    expect(voice.live?.bot).toMatchObject({ id: "A" });
    expect(live.close).not.toHaveBeenCalled();
  });

  it("ends when its bot is gone", async () => {
    await show();
    await start();
    await show({ active: { ...OWN, id: "B" }, bots: ["B"] });
    expect(live.close).toHaveBeenCalled();
    expect(voice.live).toBeNull();
  });

  it.each([
    ["a secret", roster("waiting_input", pendingCard("secret")), "held"],
    [
      "a secret beside a plain question",
      roster("waiting_input", pendingCard("text"), pendingCard("secret")),
      "held",
    ],
    ["a card not listed yet", roster("waiting_input"), "held"],
    [
      "a card not listed yet, beside a question in a group",
      roster("waiting_input", pendingCard("text", { groupId: "G" })),
      "held",
    ],
    ["a plain question", roster("waiting_input", pendingCard("text")), "open"],
    [
      "nothing while another bot asks",
      roster("idle", pendingCard("secret", { botId: "B" })),
      "open",
    ],
    ["nothing", roster("working"), "open"],
  ])("away from a bot that waits on %s", async (_what, answer, microphone) => {
    await show();
    await start();
    listSpaces.mockResolvedValue(answer);
    await show({ active: { ...OWN, id: "B" } });
    expect(voice.live?.microphone).toBe(microphone);
    expect(live.setMicrophone).toHaveBeenLastCalledWith(microphone === "open");
  });

  it.each([
    ["its question", pendingCard("text"), true],
    ["its password card", pendingCard("secret"), true],
    ["its card in a group", pendingCard("text", { groupId: "G" }), false],
    ["another bot's card", pendingCard("text", { botId: "B" }), false],
  ])("says, away from it only, that the bot waits on %s", async (_what, card, waiting) => {
    await show({ pending: [card] });
    await start();
    expect(voice.live?.waiting).toBe(false);
    await show({ active: { ...OWN, id: "B" } });
    expect(voice.live?.waiting).toBe(waiting);
    await show({ pending: [] });
    expect(voice.live?.waiting).toBe(false);
  });

  describe("marks its bot read", () => {
    const elsewhere = { active: { ...OWN, id: "B" } };
    async function leave(change: Partial<Props> = {}) {
      await show();
      const { opened } = await start();
      await act(async () => opened.onReady());
      await show({ ...elsewhere, ...change });
      return opened;
    }

    it("when a reply arrives while the person is elsewhere", async () => {
      await leave();
      expect(markBotRead).not.toHaveBeenCalled();
      await show({ unread: true });
      expect(markBotRead).toHaveBeenCalledExactlyOnceWith("A", "space");
    });

    it("in a hidden tab, where the roster stands still", async () => {
      const unread = roster("idle");
      unread.spaces[0]!.bots[0]!.unread = true;
      listSpaces.mockResolvedValue(unread);
      await leave();
      expect(markBotRead).toHaveBeenCalledExactlyOnceWith("A", "space");
    });

    it("but not once the voice is paused, when nothing is heard", async () => {
      const opened = await leave();
      await act(async () => opened.onEnd("lost"));
      await show({ unread: true });
      expect(markBotRead).not.toHaveBeenCalled();
    });

    it("but not a reply that came during the pause, which the resumed voice never says", async () => {
      const opened = await leave();
      await act(async () => opened.onEnd("lost"));
      await show({ unread: true });
      await act(async () => voice.live?.resume());
      const resumed: Opened = live.open.mock.lastCall?.[0];
      await act(async () => resumed.onReady());
      expect(voice.live?.phase).toBe("on");
      expect(markBotRead).not.toHaveBeenCalled();
      await show({ unread: false });
      await show({ unread: true });
      expect(markBotRead).toHaveBeenCalledExactlyOnceWith("A", "space");
    });

    it("but not a reply of a silent bot, even once its voice is back", async () => {
      await leave();
      await act(async () => voice.live?.toggleSilent());
      await show({ unread: true });
      await act(async () => voice.live?.toggleSilent());
      await show({ covered: true });
      expect(markBotRead).not.toHaveBeenCalled();
    });

    it("but not when the person marked it unread by hand", async () => {
      manuallyUnread.current.add("A");
      await leave({ unread: true });
      expect(markBotRead).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["ends", () => act(async () => voice.live?.end())],
    ["is back in its conversation", () => show({ active: OWN })],
  ])("reads what the bot waits on every three seconds, until the voice %s", async (_when, stop) => {
    vi.useFakeTimers();
    try {
      await show();
      await start();
      expect(listSpaces).not.toHaveBeenCalled();
      await show({ active: { ...OWN, id: "B" } });
      await act(async () => vi.advanceTimersByTimeAsync(3_000));
      expect(listSpaces).toHaveBeenCalledTimes(2);
      await stop();
      await act(async () => vi.advanceTimersByTimeAsync(9_000));
      expect(listSpaces).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the microphone closed after leaving, until a read says the secret is answered", async () => {
    vi.useFakeTimers();
    try {
      await show();
      await start();
      await show({ thread: askedLive });
      listSpaces.mockRejectedValue(new Error("offline"));
      await show({ active: { ...OWN, id: "B" }, thread: undefined });
      expect(voice.live?.microphone).toBe("held");
      listSpaces.mockResolvedValue(roster("working"));
      await act(async () => vi.advanceTimersByTimeAsync(3_000));
      expect(voice.live?.microphone).toBe("open");
    } finally {
      vi.useRealTimers();
    }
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
    expect(voice.live).toMatchObject({ phase: "opening", resumed: true });
    expect(live.open).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["unmuted", undefined, true],
    ["closed while a secret asked during the pause is open", askedLive, false],
    ["closed while a secret read with the thread is open", askedBeforeRead, false],
    ["unmuted once the secret is answered", follow(askedLive, logs(answered(2, "entry-1"))), true],
  ])("resumes with the microphone %s", async (_how, thread, microphoneOpen) => {
    await show();
    const { opened } = await start();
    await act(async () => voice.live?.toggleMicrophone());
    await act(async () => opened.onEnd("lost"));
    await show({ thread });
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
      expect(voice.live).toBeNull();
      await start();
      await act(async () => voice.live?.end());
      await hideWindow();
      expect(voice.live).toBeNull();
    });

    it("opens on a desktop that does not tell when its window is hidden", async () => {
      window.tangowDesktop = { window: {} } as unknown as TangowDesktop;
      await show();
      await start();
      expect(voice.live?.phase).toBe("opening");
    });
  });

  it.each([
    ["gives focus back to the composer when it ends", {}, 1],
    ["leaves focus alone when it ends under a cover", { hidden: true }, 0],
    ["leaves focus alone when it ends away from its bot", { away: true }, 0],
  ])("%s", async (_what, change, times) => {
    await show();
    await start();
    const focus = vi.fn();
    voice.composerFocusRef.current = { focus };
    await show(change);
    await act(async () => voice.live?.end());
    expect(voice.live).toBeNull();
    expect(focus).toHaveBeenCalledTimes(times);
  });

  describe("when it ends away from its conversation", () => {
    const add = (html: string) => {
      const host = document.body.appendChild(document.createElement("div"));
      host.innerHTML = html;
      return host.querySelector("button")!;
    };
    afterEach(() => document.body.replaceChildren());

    async function endFromPill(change: Partial<Props>, dialog?: HTMLElement, press = false) {
      await show();
      await start();
      await show(change);
      const end = add('<div class="rk-voice-pill"><button></button></div>');
      if (press) end.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      end.focus();
      if (dialog) dialog.focus();
      end.remove();
      await act(async () => voice.live?.end());
    }

    it("gives focus back to what the person left for the pill", async () => {
      const left = add("<button></button>");
      left.focus();
      await endFromPill({ away: true });
      expect(document.activeElement).toBe(left);
    });

    it("focuses nothing when a finger ended it, whatever conversation is shown", async () => {
      const composer = vi.fn();
      const left = add("<button></button>");
      left.focus();
      voice.composerFocusRef.current = { focus: composer };
      await endFromPill({ inGroup: true }, undefined, true);
      expect(document.activeElement).toBe(document.body);
      expect(composer).not.toHaveBeenCalled();
      await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" })));
    });

    it("waits for the dialog that holds the focus to close", async () => {
      const left = add("<button></button>");
      const dialog = add('<div role="dialog"><button></button></div>');
      left.focus();
      dialog.focus();
      await endFromPill({ away: true, covered: true }, dialog);
      expect(document.activeElement).toBe(dialog);
      dialog.remove();
      await show({ covered: false });
      expect(document.activeElement).toBe(left);
    });
  });

  it("reads the bot's reply aloud, not what the voice says from another window", async () => {
    const words = (seq: number, text: string, spoken?: true) =>
      entry(seq, "bot.text", { voice: spoken, blocks: [{ kind: "text", text }] });
    const asked = [words(0, "Hello.")];
    await show({ thread: read(asked) });
    await show({ thread: read([...asked, words(1, "Lisbon.", true)]) });
    expect(speaker.speak).not.toHaveBeenCalled();
    await show({
      thread: read([
        ...asked,
        words(1, "Lisbon.", true),
        words(2, "Report sent."),
        words(3, "Goodbye.", true),
      ]),
    });
    expect(speaker.speak).toHaveBeenCalledOnce();
    expect(speaker.speak).toHaveBeenCalledWith("Report sent.", {
      botId: "A",
      messageId: "entry-2",
    });
  });

  it("leaves focus in the field the person moved to when it ends", async () => {
    await show();
    await start();
    const composer = { focus: vi.fn() };
    voice.composerFocusRef.current = composer;
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    await act(async () => voice.live?.end());
    field.remove();
    expect(voice.live).toBeNull();
    expect(composer.focus).not.toHaveBeenCalled();
  });

  it("closes the microphone when the shell goes away", async () => {
    await show();
    await start();
    await act(async () => root.render(null));
    expect(live.close).toHaveBeenCalled();
  });

  it.each(["lost", "idle"] as const)(
    "makes the offer the provider needs, even after it changed elsewhere (%s)",
    async (reason) => {
      await show();
      const { opened } = await start();
      expect(opened.relays).toBeFalsy();
      status.mockResolvedValueOnce({ live: true, relay: true });
      await act(async () => opened.onEnd(reason));
      const resumed = await start();
      expect(resumed.opened.relays).toBe(true);
      status.mockRejectedValueOnce(new Error("offline"));
      await act(async () => resumed.opened.onEnd("lost"));
      expect((await start()).opened.relays).toBe(true);
    },
  );

  it("keeps a newer status when the one read after a loss arrives late", async () => {
    await show();
    const { opened } = await start();
    let answer = (_: { live: boolean }) => {};
    status.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await act(async () => opened.onEnd("lost"));
    status.mockResolvedValueOnce({ live: true, relay: true });
    await act(async () => voice.refreshVoiceStatus());
    await act(async () => answer({ live: false }));
    expect(voice.voiceStatus).toEqual({ live: true, relay: true });
  });

  describe("once it stopped by itself", () => {
    const line = { botId: "A", end: "idle", here: true };
    async function stopByItself() {
      await show();
      const { opened } = await start();
      await act(async () => opened.onReady());
      await act(async () => opened.onEnd("idle"));
      expect(voice.live).toMatchObject({ phase: "paused", unexplained: false });
      expect(voice.line).toEqual(line);
    }

    it.each([
      ["another bot", { active: { ...OWN, id: "B" } }],
      ["a group", { inGroup: true }],
    ])("keeps its line out of %s, and shows it again on return", async (_where, change) => {
      await stopByItself();
      await show(change);
      expect(voice.line).toEqual({ ...line, here: false });
      await show({ active: OWN, inGroup: false });
      expect(voice.line).toEqual(line);
    });

    it("says so from another conversation when it stops there", async () => {
      await show();
      const { opened } = await start();
      await show({ active: { ...OWN, id: "B" } });
      await act(async () => opened.onEnd("limit"));
      expect(voice.line).toEqual({ botId: "A", end: "limit", here: false });
    });

    it("drops its line when the voice opens again, and a silent end brings none", async () => {
      await stopByItself();
      await act(async () => voice.live?.resume());
      expect(voice.line).toBeNull();
      await act(async () => live.open.mock.lastCall?.[0].onEnd("lost"));
      expect(voice.line).toBeNull();
    });

    it("drops its line on a message to its bot, not to another", async () => {
      await stopByItself();
      await act(async () => voice.messageSent("B"));
      expect(voice.line).toEqual(line);
      await act(async () => voice.messageSent("A"));
      expect(voice.line).toBeNull();
      expect(voice.live?.phase).toBe("paused");
    });

    it("keeps its line when the person closes the pill", async () => {
      await stopByItself();
      await act(async () => voice.live?.end());
      expect(voice.line).toEqual(line);
    });
  });

  it("pauses when the session is lost, with nothing to explain", async () => {
    await show();
    const { opened } = await start();
    await act(async () => opened.onTurn({ speaking: false, thinking: true }));
    expect(voice.live?.thinking).toBe(true);
    await act(async () => opened.onEnd("lost"));
    expect(voice.live).toMatchObject({ phase: "paused", thinking: false, unexplained: true });
    expect(voice.line).toBeNull();
  });

  describe("when it could not open", () => {
    const line = { botId: "A", end: "refused", provider: "openai", here: true };
    const elsewhere = { active: { ...OWN, id: "B" } };
    beforeEach(() => status.mockResolvedValue({ live: true, liveProvider: "openai" }));

    it("closes in its conversation, and says why with the service it opened with", async () => {
      await show();
      const { opened } = await start();
      status.mockResolvedValue({ live: true, liveProvider: "gemini" });
      await act(async () => voice.refreshVoiceStatus());
      await act(async () => opened.onEnd("refused"));
      expect(voice.live).toBeNull();
      expect(voice.canOpenLive).toBe(true);
      expect(voice.line).toEqual(line);
    });

    it("closes too when it ends before the opening returns", async () => {
      await show();
      live.open.mockImplementation(({ onEnd }: Opened) => {
        onEnd("blocked");
        return live;
      });
      await start();
      expect(voice.live).toBeNull();
      expect(voice.line).toEqual({ ...line, end: "blocked" });
      await show({ hidden: true });
      expect(voice.live).toBeNull();
    });

    async function failElsewhere(end: LiveVoiceEnd, where: Partial<Props> = elsewhere) {
      await show();
      const { opened } = await start();
      await show(where);
      await act(async () => opened.onEnd(end));
      expect(voice.live?.phase).toBe("paused");
    }

    it.each([
      ["another bot", elsewhere],
      ["under a cover", { covered: true }],
    ])("stays paused, %s, until the return leaves its line alone", async (_where, change) => {
      await failElsewhere("quota", change);
      expect(voice.live?.failure).toBe("quota");
      const focus = vi.fn();
      voice.composerFocusRef.current = { focus };
      await show({ active: OWN, covered: false });
      expect(voice.live).toBeNull();
      expect(voice.canOpenLive).toBe(true);
      expect(voice.line).toEqual({ ...line, end: "quota" });
      expect(focus).toHaveBeenCalledOnce();
      expect(live.open).toHaveBeenCalledOnce();
    });

    it.each(["lost", "idle", "limit"] as const)(
      "stays paused on return when it had only stopped (%s)",
      async (end) => {
        await failElsewhere(end);
        expect(voice.live?.failure).toBeUndefined();
        await show({ active: OWN });
        expect(voice.live?.phase).toBe("paused");
      },
    );

    it("offers to resume again once its failure is dismissed, and opens only when asked", async () => {
      await failElsewhere("refused");
      await act(async () => voice.dismissLine());
      expect(voice.live).toMatchObject({ phase: "paused", failure: undefined });
      await show({ active: OWN });
      expect(voice.live?.phase).toBe("paused");
      expect(live.open).toHaveBeenCalledOnce();
      await show(elsewhere);
      await act(async () => voice.live?.resume());
      await act(async () => live.open.mock.lastCall?.[0].onEnd("refused"));
      expect(voice.live?.failure).toBe("refused");
    });

    it("gives its place to a newer end, and goes when dismissed", async () => {
      await show();
      await act(async () => (await start()).opened.onEnd("refused"));
      const { opened } = await start();
      expect(voice.line).toBeNull();
      await act(async () => opened.onEnd("unavailable"));
      expect(voice.line).toEqual({ ...line, end: "unavailable" });
      await act(async () => voice.dismissLine());
      expect(voice.line).toBeNull();
    });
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
    await act(async () => voice.live?.end());
    await start();
    expect(live.setMicrophone).toHaveBeenLastCalledWith(true);
  });

  it.each([
    ["a secret asked live", askedLive, "held"],
    ["a secret asked before the thread was read", askedBeforeRead, "held"],
    ["a secret while another run starts", follow(askedBeforeRead, starts("other")), "held"],
    [
      "a secret under a newer plain question",
      read([ask(1, "run", "secret"), ask(2, "other", "text")], "other"),
      "held",
    ],
    [
      "a plain question after an answered secret in the same message",
      read([ask(1, "run", "secret"), answered(2, "entry-1"), ask(3, "run", "text")], "run"),
      "open",
    ],
    [
      "a secret after an unanswered plain question in the same message",
      read([ask(1, "run", "text"), ask(2, "run", "secret")], "run"),
      "held",
    ],
    ["a card not shown yet", read([], "run"), "held"],
    ["a plain answer", read([ask(1, "run", "text")], "run"), "open"],
    [
      "a plain answer asked live",
      follow(read([]), starts("run"), logs(ask(1, "run", "text"))),
      "open",
    ],
    ["an approval", read([approval(1, "run")], "run"), "open"],
    ["nothing", follow(read([]), starts("run")), "open"],
  ] as const)("while the thread waits on %s", async (_what, thread, microphone) => {
    await show();
    await start();
    await show({ thread });
    expect(voice.live?.microphone).toBe(microphone);
    expect(live.setMicrophone).toHaveBeenLastCalledWith(microphone === "open");
  });

  it.each([
    ["the secret asked live is answered", askedLive, logs(answered(2, "entry-1")), false],
    ["it was muted before the secret", askedLive, logs(answered(2, "entry-1")), true],
    ["the secret read is answered", askedBeforeRead, logs(answered(2, "entry-1")), false],
    ["the run that asked is stopped", askedBeforeRead, logs(stopped(2, "run")), false],
    ["a run is stopped before its card shows", read([], "run"), logs(stopped(1, "run")), false],
  ])("gives the microphone back as it was left when %s", async (_when, thread, end, muted) => {
    await show();
    await start();
    if (muted) await act(async () => voice.live?.toggleMicrophone());
    await show({ thread });
    await act(async () => voice.live?.toggleMicrophone());
    expect(live.setMicrophone).toHaveBeenLastCalledWith(false);
    await show({ thread: follow(thread, end) });
    expect(voice.live?.microphone).toBe(muted ? "muted" : "open");
    expect(live.setMicrophone).toHaveBeenLastCalledWith(!muted);
  });

  describe("silent", () => {
    const said = (seq: number, text: string) =>
      entry(seq, "bot.text", { blocks: [{ kind: "text", text }], voice: true });
    const before = read([said(0, "Hello.")]);
    async function startSilent() {
      await show({ thread: before });
      const { opened } = await start();
      await act(async () => opened.onReady());
      await act(async () => voice.live?.toggleSilent());
      return (text: string, repeats = false) => act(async () => opened.onSaying(text, repeats));
    }

    it("stays so for the next voice on this device, and plays again once asked", async () => {
      await show();
      await start();
      expect(live.setSilent).toHaveBeenLastCalledWith(false);
      await act(async () => voice.live?.toggleSilent());
      expect(live.setSilent).toHaveBeenLastCalledWith(true);
      await act(async () => root.unmount());
      root = createRoot(document.createElement("div"));
      await show();
      await start();
      expect(live.setSilent).toHaveBeenLastCalledWith(true);
      await act(async () => voice.live?.toggleSilent());
      expect(live.setSilent).toHaveBeenLastCalledWith(false);
    });

    it("writes only while silent, and does not show the bot speaking", async () => {
      const say = await startSilent();
      await act(async () => voice.live?.toggleSilent());
      await act(async () =>
        live.open.mock.lastCall?.[0].onTurn({ speaking: true, thinking: true }),
      );
      await say("Yes,");
      expect(voice.live).toMatchObject({
        writes: undefined,
        speaking: true,
        thinking: true,
      });
      await act(async () => voice.live?.toggleSilent());
      expect(voice.live).toMatchObject({ writes: "Yes,", speaking: false, thinking: false });
    });

    it("says where the thread ended as the voice came on, and on again", async () => {
      const ends = (seq: number) =>
        show({ thread: read([entry(seq, "user.message", { blocks: [], source: "app" })]) });
      await ends(5);
      const { opened } = await start();
      await act(async () => opened.onReady());
      await ends(6);
      expect(voice.live?.since).toBe(5);
      await act(async () => opened.onEnd("idle"));
      await act(async () => voice.live?.resume());
      await act(async () => live.open.mock.lastCall?.[0].onReady());
      expect(voice.live?.since).toBe(6);
    });

    it("keeps writing when an older page brings a voice reply of its own", async () => {
      const recent = read([entry(5, "user.message", { blocks: [], source: "app" })]);
      await show({ thread: recent });
      const { opened } = await start();
      await act(async () => opened.onReady());
      await act(async () => voice.live?.toggleSilent());
      await act(async () => opened.onSaying("Yes,", false));
      await show({ thread: { ...recent, entries: [said(0, "Hello."), ...recent.entries] } });
      expect(voice.live?.writes).toBe("Yes,");
    });

    it.each([
      [
        "the saved reply is in the thread",
        () => show({ thread: follow(before, logs(said(1, "Yes."))) }),
      ],
      ["another message is sent to the bot", () => act(async () => voice.messageSent("A"))],
      ["the person is elsewhere", () => show({ active: { ...OWN, id: "B" } })],
      ["the voice pauses", () => act(async () => live.open.mock.lastCall?.[0].onEnd("idle"))],
    ])("writes the voice's words until %s", async (_when, change) => {
      const say = await startSilent();
      await say("Yes.");
      expect(voice.live?.writes).toBe("Yes.");
      await change();
      expect(voice.live?.writes).toBeUndefined();
    });

    it("leaves unread what it answers alone away from its conversation, and only that", async () => {
      vi.useFakeTimers();
      try {
        const say = await startSilent();
        const settle = () => act(async () => vi.advanceTimersByTime(1_000));
        await say("Yes.");
        await show({ active: { ...OWN, id: "B" } });
        expect(voice.live?.reads).toBeUndefined();
        await settle();
        await say("The bot will write this.", true);
        await settle();
        expect(markBotUnreadIfAway).not.toHaveBeenCalled();
        await say("");
        await say("Yes.");
        await settle();
        expect(markBotUnreadIfAway).toHaveBeenCalledExactlyOnceWith("A", "space");
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows over another app what comes while its open conversation stands behind", async () => {
      vi.useFakeTimers();
      try {
        const say = await startSilent();
        const settle = () => act(async () => vi.advanceTimersByTime(1_000));
        await say("Yes.");
        await show({ afloat: window });
        expect(voice.live?.reads).toBeUndefined();
        await settle();
        expect(markBotUnreadIfAway).not.toHaveBeenCalled();
        await say("Yes. On Tuesday.");
        expect(voice.live).toMatchObject({ reads: "Yes. On Tuesday.", writes: "Yes. On Tuesday." });
        await settle();
        expect(markBotUnreadIfAway).toHaveBeenCalledExactlyOnceWith("A", "space");
        await show({ afloat: null });
        expect(voice.live?.reads).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps its words on screen past that time while the keyboard is on their link", async () => {
      vi.useFakeTimers();
      const card = document.body.appendChild(document.createElement("div"));
      try {
        card.dataset.voiceText = "";
        const link = card.appendChild(document.createElement("button"));
        const say = await startSilent();
        await show({ active: { ...OWN, id: "B" } });
        await say("Yes.");
        link.focus();
        await act(async () => vi.advanceTimersByTime(20_000));
        expect(voice.live?.reads).toBe("Yes.");
        await act(async () => link.blur());
        expect(voice.live?.reads).toBeUndefined();
      } finally {
        card.remove();
        vi.useRealTimers();
      }
    });

    it("shows its words away from it for the time to read them, then what it asks", async () => {
      vi.useFakeTimers();
      try {
        const say = await startSilent();
        await say("I am on it.", true);
        expect(voice.live).toMatchObject({ writes: undefined, reads: undefined });
        await show({ active: { ...OWN, id: "B" } });
        expect(voice.live?.reads).toBe("I am on it.");
        await act(async () => vi.advanceTimersByTime(3_000));
        await say("I am on it. One moment.", true);
        await act(async () => vi.advanceTimersByTime(3_000));
        expect(voice.live?.reads).toBe("I am on it. One moment.");
        await act(async () => vi.advanceTimersByTime(3_000));
        expect(voice.live?.reads).toBeUndefined();

        await show({ pending: [pendingCard("text")] });
        expect(voice.live?.reads).toBe("Which?");
        await say("Lisbon or Porto?");
        expect(voice.live?.reads).toBe("Lisbon or Porto?");
        await say("");
        expect(voice.live?.reads).toBe("Which?");
        await act(async () => voice.live?.toggleSilent());
        expect(voice.live).toMatchObject({ reads: undefined, waiting: true });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("does not read replies aloud over the voice", async () => {
    await show();
    await start();
    await show({ replies: ["Hello.", "During."] });
    expect(speaker.speak).not.toHaveBeenCalled();
    await act(async () => voice.live?.end());
    await show({ replies: ["Hello.", "During.", "After."] });
    expect(speaker.speak).toHaveBeenCalledExactlyOnceWith("After.", expect.anything());
  });
});
