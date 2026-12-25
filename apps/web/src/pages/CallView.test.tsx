// @vitest-environment jsdom

import type { MessageBlock } from "@tangow/contracts";
import { EntryId } from "@tangow/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// vitest doesn't run the lingui macro/babel transform, so these macro imports must be
// mocked to a plain passthrough (same pattern as AskCard.test.tsx).
function identityTag(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((acc, part, index) => `${acc}${part}${values[index] ?? ""}`, "");
}
vi.mock("@lingui/core/macro", () => ({ t: identityTag }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: identityTag }),
  Trans: ({ children }: { children?: unknown }) => children,
}));
vi.mock("../lib/dictation", () => ({
  dictation: {
    state: { status: "idle", transcript: "" },
    listen: vi.fn(),
    stop: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("../lib/tts", () => ({
  speaker: {
    state: { status: "idle" },
    speak: vi.fn(),
    stop: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("../lib/desktop", () => ({ desktopBridge: () => null }));

import { dictation } from "../lib/dictation";
import { speaker } from "../lib/tts";
import type { CallThread } from "./CallView";
import { CallView } from "./CallView";

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

const onAnswer = vi.fn(async () => {});

function call(thread: CallThread) {
  return (
    <CallView
      botId="bot-1"
      botName="Claudius"
      botColor="#000000"
      transcribe={false}
      thread={thread}
      onSend={async () => {}}
      onFollowUp={async () => {}}
      onAnswer={onAnswer}
      onClose={() => {}}
    />
  );
}

function renderCall(block: AskBlock): string {
  return renderToStaticMarkup(
    call({
      messages: [],
      running: false,
      ask: { block, target: { thread: { botId: "bot-1" }, runId: "run-1", messageId: "msg-1" } },
    }),
  );
}

it("speaks the published reply once and stays silent through its live updates", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  const root = createRoot(document.createElement("div"));
  const render = (thread: CallThread) => act(() => root.render(call(thread)));
  const show = (block: MessageBlock) => {
    const live = block.kind === "progress";
    return render({
      messages: [
        {
          kind: "message",
          role: "bot",
          botId: "bot-1",
          runId: "run-1",
          id: EntryId.parse(live ? "progress:run-1" : "reply"),
          ts: "2026-01-01T00:00:00.000Z",
          live: live ? true : undefined,
          blocks: [block],
        },
      ],
      running: live,
      ask: null,
    });
  };
  try {
    await render({ messages: [], running: false, ask: null });
    await act(() => vi.mocked(dictation.listen).mock.calls[0]![0].onFinal("When?"));
    await show({ kind: "progress", text: "Tuesday" });
    await show({ kind: "progress", text: "Tuesday afternoon" });
    expect(speaker.speak).not.toHaveBeenCalled();
    await show({ kind: "text", text: "Tuesday afternoon at 3." });
    expect(vi.mocked(speaker.speak).mock.calls.map(([text]) => text)).toEqual([
      "Tuesday afternoon at 3.",
    ]);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

describe("replies that arrive during a call", () => {
  type Dictated = Parameters<typeof dictation.listen>[0];
  const reply = (
    id: string,
    blocks: MessageBlock[] = [{ kind: "text", text: id }],
  ): CallThread["messages"][number] => ({
    kind: "message",
    role: "bot",
    botId: "bot-1",
    runId: "run-1",
    id: EntryId.parse(id),
    ts: "2026-01-01T00:00:00.000Z",
    blocks,
  });
  const question = (block: Partial<AskBlock> = {}) => {
    const asked: AskBlock = { kind: "ask", text: "when?", ...block };
    return {
      message: reply("question", [asked]),
      ask: {
        block: asked,
        target: { thread: { botId: "bot-1" }, runId: "run-1", messageId: "card" },
      },
    };
  };
  const spoken = () => vi.mocked(speaker.speak).mock.calls.map(([text]) => text);
  const mic = (state: Partial<typeof dictation.state>) =>
    Object.assign(dictation, { state: { status: "idle", transcript: "", ...state } });
  const voice = (state: typeof speaker.state) => {
    Object.assign(speaker, { state });
    for (const [watch] of vi.mocked(speaker.subscribe).mock.calls) watch(state);
  };
  const finishSpeaking = () => act(() => voice({ status: "idle" }));
  const press = (key: string) =>
    act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key })));
  const say = (text: string) => {
    mic({});
    vi.mocked(dictation.listen).mock.lastCall![0].onFinal(text);
  };

  type Show = (messages: CallThread["messages"], thread?: Partial<CallThread>) => Promise<void>;
  async function inCall(run: (show: Show, view: HTMLElement) => Promise<void>) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    const view = document.createElement("div");
    const root = createRoot(view);
    try {
      await run(
        (messages, thread) =>
          act(async () => root.render(call({ messages, running: true, ask: null, ...thread }))),
        view,
      );
    } finally {
      await act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mic({});
    Object.assign(speaker, { state: { status: "idle" } });
    vi.mocked(dictation.listen).mockImplementation(async (_: Dictated) => {
      mic({ status: "listening" });
    });
    vi.mocked(dictation.stop).mockImplementation(() => mic({}));
    // Like the real speaker, a new speech first clears what the last one left, errors included.
    vi.mocked(speaker.stop).mockImplementation(() => {
      if (speaker.state.status !== "idle" || speaker.state.error) voice({ status: "idle" });
    });
    vi.mocked(speaker.speak).mockImplementation(async () => {
      speaker.stop();
      voice({ status: "speaking" });
    });
  });

  it("speaks each new reply in turn while the mic is open, and none from before the call", () =>
    inCall(async (show) => {
      const [old, onIt, first, second] = ["old", "on it", "first", "second"].map((id) => reply(id));
      await show([old!]);
      await show([old!, onIt!]);
      expect(spoken()).toEqual(["on it"]);
      await show([old!, onIt!, first!, second!]);
      expect(spoken()).toEqual(["on it"]);
      await finishSpeaking();
      await finishSpeaking();
      expect(spoken()).toEqual(["on it", "first", "second"]);
      await finishSpeaking();
      expect(dictation.state.status).toBe("listening");
    }));

  it("keeps the mic closed while it reads the next reply after one could not be spoken", () =>
    inCall(async (show) => {
      await show([]);
      await show([reply("first"), reply("second")]);
      await act(() => voice({ status: "idle", error: "failed" }));
      expect(spoken()).toEqual(["first", "second"]);
      expect(speaker.state.status).toBe("speaking");
      expect(dictation.state.status).toBe("idle");
    }));

  it.each([
    ["on a reply with nothing to read", [reply("image", [])]],
    ["without a reply", []],
  ])("opens the mic once a run ends %s", (_, messages) =>
    inCall(async (show) => {
      await show([]);
      await act(() => say("thanks"));
      await show(messages);
      expect(dictation.state.status).toBe("idle");
      await show(messages, { running: false });
      expect(dictation.state.status).toBe("listening");
    }),
  );

  it("does not read a waiting question once it was answered on screen", () =>
    inCall(async (show) => {
      await show([]);
      await show([reply("long")]);
      await show([reply("long"), question().message]);
      await show([reply("long"), question({ status: "answered" }).message]);
      await finishSpeaking();
      expect(spoken()).toEqual(["long"]);
      expect(dictation.state.status).toBe("listening");
    }));

  const fail = () => {
    mic({ error: "failed" });
    for (const [watch] of vi.mocked(dictation.subscribe).mock.calls) watch(dictation.state);
  };
  it.each([
    ["words are heard", { status: "listening", transcript: "and" }, () => say("and tomorrow?")],
    ["sound turns out to be noise", { status: "listening", hearing: true }, () => say("")],
    ["their recording cannot be transcribed", { status: "transcribing" }, fail],
  ] as const)("waits for the person to finish when %s", (_, talking, finish) =>
    inCall(async (show) => {
      await show([]);
      mic(talking);
      await show([reply("answer")]);
      expect(spoken()).toEqual([]);
      await act(finish);
      await show([reply("answer")]);
      expect(spoken()).toEqual(["answer"]);
    }),
  );

  it.each([
    ["words", "tomorrow"],
    ["noise", ""],
  ])("takes only what follows a question as its answer when it arrived during %s", (_, during) =>
    inCall(async (show) => {
      const { message, ask } = question();
      await show([]);
      mic({ status: "listening", hearing: true });
      await show([message], { ask });
      await act(() => say(during));
      expect(onAnswer).not.toHaveBeenCalled();
      expect(spoken()).toEqual([expect.stringContaining("when?")]);
      await finishSpeaking();
      await act(() => say("on Tuesday"));
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith(ask.target, "on Tuesday");
    }),
  );

  it("lets the person finish before it reads a question only the screen can answer", () =>
    inCall(async (show) => {
      const { message, ask } = question({ questions: [{ id: "q", question: "when?" }] });
      await show([]);
      const talking = { status: "listening", transcript: "and" } as const;
      mic(talking);
      await show([message], { ask });
      expect(dictation.state).toMatchObject(talking);
      await act(() => say("and tomorrow?"));
      expect(spoken()).toEqual([expect.stringContaining("when?")]);
    }));

  it("skips to a waiting question when the person interrupts, then to their turn", () =>
    inCall(async (show) => {
      const { message, ask } = question();
      await show([]);
      await show([reply("long")]);
      await show([reply("long"), reply("more"), message, reply("reminder")], { ask });
      await press(" ");
      expect(spoken()).toEqual(["long", expect.stringContaining("when?")]);
      expect(speaker.state.status).toBe("speaking");
      await press(" ");
      expect(spoken()).toHaveLength(2);
      expect(dictation.state.status).toBe("listening");
    }));

  it("finishes what it is saying when the person unmutes", () =>
    inCall(async (show, view) => {
      const mute = () => act(() => view.querySelector<HTMLElement>('[aria-label="Mute"]')!.click());
      await show([]);
      await mute();
      await show([reply("answer")]);
      await mute();
      expect(speaker.state.status).toBe("speaking");
      await finishSpeaking();
      expect(dictation.state.status).toBe("listening");
    }));
});

const spawnActions: NonNullable<AskBlock["actions"]> = [
  { id: "allow", label: "Create bot", outcome: "created" },
  { id: "deny", label: "Cancel", outcome: "cancelled" },
];

describe("CallView approval actions", () => {
  it("offers only Cancel on a Create bot card", () => {
    const html = renderCall({
      kind: "ask",
      text: "Create bot “Veille”?",
      approvalEffectId: "effect-1",
      detail: "Title: Veille",
      actions: spawnActions,
      spawnBot: {
        name: "Veille",
        title: "Veille",
        instructions: "Track them.",
        prompt: "",
        computerMode: "",
      },
    });

    expect(html).toContain("Cancel");
    expect(html).not.toContain("Create bot");
  });

  it("keeps both actions, correctly labelled, on an approval that is not a Create bot card", () => {
    const html = renderCall({
      kind: "ask",
      text: "Create bot “Veille”?",
      approvalEffectId: "effect-1",
      actions: spawnActions,
    });

    expect(html).toContain("Create bot");
    expect(html).toContain("Cancel");
    expect(html).not.toContain("Create space");
  });
});
