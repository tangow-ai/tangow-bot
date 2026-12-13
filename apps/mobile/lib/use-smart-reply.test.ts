// @vitest-environment jsdom

import { EntryId } from "@tangow/contracts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { TextInput } from "react-native";
import { expect, it, vi } from "vitest";
import type { MobileMessage } from "./api";
import { useSmartReply } from "./use-smart-reply";

const setConversation = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({ setConversation }) }));
vi.mock("react-native", () => ({ findNodeHandle: (field: { tag: number }) => field.tag }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("./live-notifications", () => ({}));

it("skips streamed tokens, refreshes on blur and primes the replacement field after dictation", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const input = { current: { tag: 1 } as unknown as TextInput | null };
  const message = {
    kind: "message",
    role: "bot",
    botId: "b1",
    id: EntryId.parse("m1"),
    ts: "2026-12-09T10:00:00.000Z",
    blocks: [{ kind: "text", text: "Tea?" }],
  } satisfies MobileMessage;
  let blur: () => void;
  type Props = { token?: string; dictating?: boolean; name?: string };
  function Composer({ token, dictating = false, name = "Bot" }: Props) {
    const reply: MobileMessage = {
      ...message,
      id: EntryId.parse("m2"),
      live: token === undefined ? undefined : true,
      blocks: [{ kind: "text", text: token ?? "Any milk?" }],
    };
    blur = useSmartReply(input, {
      rows: [{ item: message }, { item: reply }],
      snapshot: { threadId: "t1" },
      botId: "b1",
      displayName: name,
      dictating,
    });
    return null;
  }
  function show(props: Props) {
    act(() => root.render(createElement(Composer, props)));
  }

  try {
    show({ token: "A" });
    expect(setConversation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ entries: [expect.objectContaining({ text: "Tea?" })] }),
    );
    show({ token: "Any" });
    expect(setConversation).toHaveBeenCalledTimes(1);

    show({});
    expect(setConversation).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({
        entries: expect.arrayContaining([expect.objectContaining({ text: "Any milk?" })]),
      }),
    );
    show({ name: "Renamed" });
    const renamed = expect.objectContaining({ names: { "bot:b1": "Renamed" } });
    expect(setConversation).toHaveBeenLastCalledWith(1, renamed);

    setConversation.mockClear();
    blur!();
    expect(setConversation).toHaveBeenCalledWith(1, renamed);
    input.current = null;
    show({ name: "Renamed", dictating: true });
    expect(setConversation).toHaveBeenCalledTimes(1);
    input.current = { tag: 2 } as unknown as TextInput;
    show({ name: "Renamed" });
    expect(setConversation).toHaveBeenLastCalledWith(2, renamed);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
