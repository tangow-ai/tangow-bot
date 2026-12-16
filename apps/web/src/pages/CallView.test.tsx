// @vitest-environment jsdom

import type { MessageBlock } from "@tangow/contracts";
import { EntryId } from "@tangow/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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
  dictation: { listen: vi.fn(), stop: vi.fn(), subscribe: vi.fn(() => () => {}) },
}));
vi.mock("../lib/tts", () => ({
  speaker: { speak: vi.fn(), stop: vi.fn(), subscribe: vi.fn(() => () => {}) },
}));
vi.mock("../lib/desktop", () => ({ desktopBridge: () => null }));

import { dictation } from "../lib/dictation";
import { speaker } from "../lib/tts";
import type { CallThread } from "./CallView";
import { CallView } from "./CallView";

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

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
      onAnswer={async () => {}}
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
