import type { ThreadRow } from "@tangow/core";
import { sameJson } from "@tangow/core";
import { requireOptionalNativeModule } from "expo";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef } from "react";
import type { TextInput } from "react-native";
import { findNodeHandle, Keyboard } from "react-native";
import type { MobileMe, MobileSnapshot } from "./api";
import type { SmartReplyConversation } from "./smart-reply";
import { smartReplyConversation } from "./smart-reply";

const native = requireOptionalNativeModule<{
  setConversation(viewTag: number, conversation: SmartReplyConversation | null): Promise<void>;
}>("TangowSmartReply");

type SmartReplyOptions = {
  rows: readonly Pick<ThreadRow, "item">[];
  snapshot: Pick<MobileSnapshot, "threadId" | "members" | "people"> | null;
  viewer?: Pick<MobileMe, "userId" | "name">;
  creatorId?: string;
  botId?: string;
  displayName?: string;
  dictating: boolean;
};

/**
 * Hands the thread to the keyboard for Apple Intelligence's Smart Reply once the keyboard is up. A
 * field that already held the conversation when it took focus kept the keyboard back until it had
 * read it, a pause on each thread's first tap, so blur takes the conversation back too.
 */
export function useSmartReply(
  input: RefObject<TextInput | null>,
  { rows, snapshot, viewer, creatorId, botId, displayName, dictating }: SmartReplyOptions,
) {
  const { threadId, members, people } = snapshot ?? {};
  const context = useRef<SmartReplyConversation | null>(null);
  /** The field holds `context`: it changes with the thread while the keyboard is up. */
  const handed = useRef(false);

  const hand = useCallback(
    (conversation: SmartReplyConversation | null) => {
      const tag = native ? findNodeHandle(input.current) : null;
      if (tag != null) void native?.setConversation(tag, conversation).catch(() => undefined);
    },
    [input],
  );

  useEffect(() => {
    if (!native) return;
    const shown = Keyboard.addListener("keyboardDidShow", () => {
      if (!context.current || !input.current?.isFocused()) return;
      handed.current = true;
      hand(context.current);
    });
    return () => shown.remove();
  }, [input, hand]);

  useEffect(() => {
    // Dictation unmounts the field: its replacement starts without the conversation.
    if (!native || !threadId || dictating || !input.current) {
      // A thread that changes under an open keyboard must not leave the last one's on the field.
      if (handed.current) hand(null);
      context.current = null;
      handed.current = false;
      return;
    }
    const conversation = smartReplyConversation(rows, {
      threadId,
      viewerUserId: viewer?.userId,
      viewerName: viewer?.name,
      creatorId,
      botName: (id) =>
        members?.find((member) => member.botId === id)?.name ??
        (id === botId ? displayName : undefined),
      personName: (id) => people?.find((person) => person.userId === id)?.name,
    });
    if (sameJson(context.current, conversation)) return;
    context.current = conversation;
    // Built after the keyboard came up (the thread was still loading): hand it over now.
    if (!handed.current && !(input.current.isFocused() && Keyboard.isVisible())) return;
    handed.current = true;
    hand(conversation);
  }, [
    input,
    threadId,
    rows,
    members,
    people,
    viewer,
    creatorId,
    botId,
    displayName,
    dictating,
    hand,
  ]);

  return useCallback(() => {
    if (!handed.current) return;
    handed.current = false;
    hand(null);
  }, [hand]);
}
