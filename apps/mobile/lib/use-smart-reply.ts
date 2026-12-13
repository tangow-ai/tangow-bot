import type { ThreadRow } from "@tangow/core";
import { requireOptionalNativeModule } from "expo";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef } from "react";
import type { TextInput } from "react-native";
import { findNodeHandle } from "react-native";
import type { MobileMe, MobileSnapshot } from "./api";
import { sameJson } from "./api";
import type { SmartReplyConversation } from "./smart-reply";
import { smartReplyConversation } from "./smart-reply";

const native = requireOptionalNativeModule<{
  setConversation(viewTag: number, conversation: SmartReplyConversation): Promise<void>;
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

export function useSmartReply(
  input: RefObject<TextInput | null>,
  { rows, snapshot, viewer, creatorId, botId, displayName, dictating }: SmartReplyOptions,
) {
  const { threadId, members, people } = snapshot ?? {};
  const context = useRef<SmartReplyConversation | null>(null);

  // iOS reads once per focus. Refresh on blur to prepare for the next focus.
  const refresh = useCallback(() => {
    if (!native || !context.current) return;
    const tag = findNodeHandle(input.current);
    if (tag != null) void native.setConversation(tag, context.current).catch(() => undefined);
  }, [input]);

  useEffect(() => {
    // Dictation unmounts the field. Its replacement needs the context even if nothing changed.
    if (!native || !threadId || dictating || !input.current) {
      context.current = null;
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
    refresh();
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
    refresh,
  ]);

  return refresh;
}
