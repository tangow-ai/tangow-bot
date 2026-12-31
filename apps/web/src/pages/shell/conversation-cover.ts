import { createContext, useContext, useEffect } from "react";

/** Tells the shell that a full-screen view opened from a message covers the conversation. */
export const ConversationCover = createContext<(covered: boolean) => void>(() => undefined);

export function useCoversConversation(open: boolean) {
  const cover = useContext(ConversationCover);
  useEffect(() => {
    if (!open) return;
    cover(true);
    return () => cover(false);
  }, [open, cover]);
}
