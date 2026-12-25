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
  const reply = (id: string): CallThread["messages"][number] => ({
    kind: "message",
    role: "bot",
    botId: "bot-1",
    runId: "run-1",
    id: EntryId.parse(id),
    ts: "2026-01-01T00:00:00.000Z",
    blocks: [{ kind: "text", text: id }],
  });
  const spoken = () => vi.mocked(speaker.speak).mock.calls.map(([text]) => text);
  const mic = (state: Partial<typeof dictation.state>) =>
    Object.assign(dictation, { state: { status: "idle", transcript: "", ...state } });
  const voice = (status: "idle" | "speaking") => {
    Object.assign(speaker, { state: { status } });
    for (const [watch] of vi.mocked(speaker.subscribe).mock.calls) watch({ status });
  };
  const say = (text: string) => {
    mic({});
    vi.mocked(dictation.listen).mock.lastCall![0].onFinal(text);
  };

  async function inCall(
    run: (show: (...ids: string[]) => Promise<void>) => Promise<void>,
    asked: CallThread["ask"] = null,
  ) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    const root = createRoot(document.createElement("div"));
    try {
      await run((...ids) =>
        act(async () =>
          root.render(
            call({ messages: ids.map(reply), running: true, ask: ids.length ? asked : null }),
          ),
        ),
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
  });

  it("speaks each new reply in turn while the mic is open, and none from before the call", () =>
    inCall(async (show) => {
      await show("old");
      await show("old", "on it");
      expect(spoken()).toEqual(["on it"]);
      await act(() => voice("speaking"));
      await show("old", "on it", "first", "second");
      expect(spoken()).toEqual(["on it"]);
      await act(() => voice("idle"));
      await act(() => voice("idle"));
      expect(spoken()).toEqual(["on it", "first", "second"]);
      await act(() => voice("idle"));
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
      await show();
      mic(talking);
      await show("answer");
      expect(spoken()).toEqual([]);
      await act(finish);
      await show("answer");
      expect(spoken()).toEqual(["answer"]);
    }),
  );

  it("asks a question that arrived while they were talking instead of taking it as answered", () =>
    inCall(
      async (show) => {
        await show();
        mic({ status: "listening", transcript: "yes" });
        await show("approve?");
        await act(() => say("yes"));
        expect(onAnswer).not.toHaveBeenCalled();
        expect(spoken()).toEqual(["approve?"]);
        await act(() => say("yes"));
        expect(onAnswer).toHaveBeenCalledOnce();
      },
      {
        block: { kind: "ask", text: "approve?" },
        target: { thread: { botId: "bot-1" }, runId: "run-1", messageId: "card" },
      },
    ));

  it("drops the replies still waiting when the person interrupts", () =>
    inCall(async (show) => {
      await show();
      await show("long");
      await act(() => voice("speaking"));
      await show("long", "more");
      vi.mocked(speaker.stop).mockImplementationOnce(() => voice("idle"));
      await act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: " " })));
      expect(spoken()).toEqual(["long"]);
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
