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
const keyboard = vi.hoisted(() => ({ shown: () => {}, visible: false }));
vi.mock("react-native", () => ({
  findNodeHandle: (field: { tag: number } | null) => field?.tag ?? null,
  Keyboard: {
    isVisible: () => keyboard.visible,
    addListener: (_event: string, listener: () => void) => {
      keyboard.shown = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("./live-notifications", () => ({}));

it("hands the conversation over once the keyboard is up, skips streamed tokens and takes it back on blur", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const field = (tag: number) => ({ tag, isFocused: () => true }) as unknown as TextInput;
  const input = { current: field(1) as TextInput | null };
  const message = {
    kind: "message",
    role: "bot",
    botId: "b1",
    id: EntryId.parse("m1"),
    ts: "2026-12-09T10:00:00.000Z",
    blocks: [{ kind: "text", text: "Tea?" }],
  } satisfies MobileMessage;
  let blur: () => void;
  type Props = { token?: string; dictating?: boolean; name?: string; threadless?: boolean };
  function Composer({ token, dictating = false, name = "Bot", threadless = false }: Props) {
    const reply: MobileMessage = {
      ...message,
      id: EntryId.parse("m2"),
      live: token === undefined ? undefined : true,
      blocks: [{ kind: "text", text: token ?? "Any milk?" }],
    };
    blur = useSmartReply(input, {
      rows: [{ item: message }, { item: reply }],
      snapshot: threadless ? null : { threadId: "t1" },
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
    // Not before focus: the keyboard would wait on it.
    expect(setConversation).not.toHaveBeenCalled();
    keyboard.shown();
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

    blur!();
    expect(setConversation).toHaveBeenLastCalledWith(1, null);
    setConversation.mockClear();
    show({ name: "Renamed" });
    expect(setConversation).not.toHaveBeenCalled();

    // The conversation arrives after the keyboard came up: it is handed over then.
    keyboard.visible = true;
    show({ name: "Late" });
    expect(setConversation).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ names: { "bot:b1": "Late" } }),
    );
    keyboard.visible = false;

    input.current = null;
    show({ name: "Renamed", dictating: true });
    // The field it was on is gone: nothing to take back.
    setConversation.mockClear();
    input.current = field(2);
    show({ name: "Renamed" });
    expect(setConversation).not.toHaveBeenCalled();
    keyboard.shown();
    expect(setConversation).toHaveBeenLastCalledWith(
      2,
      expect.objectContaining({ names: { "bot:b1": "Renamed" } }),
    );

    // The thread changes under the open keyboard: its conversation leaves the field.
    show({ name: "Renamed", threadless: true });
    expect(setConversation).toHaveBeenLastCalledWith(2, null);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
