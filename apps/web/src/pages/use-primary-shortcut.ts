import { useEffect, useRef, useState } from "react";
import { onOpenPrimaryShortcut } from "../lib/desktop-shortcut";

type PrimaryBot = { id: string; spaceId: string };

/**
 * The macOS app's global shortcut: the primary bot's conversation opens, Settings closes, and
 * the composer takes the keyboard once that conversation is the one shown. A press that opened
 * the app waits for the roster to name the primary bot.
 */
export function usePrimaryShortcut({
  primaryBot,
  activeBotId,
  openSpaceChat,
  closeSettings,
}: {
  primaryBot: PrimaryBot | undefined;
  activeBotId: string | undefined;
  openSpaceChat: (spaceId: string, path: string) => void;
  closeSettings: () => void;
}) {
  const latest = useRef({ primaryBot, openSpaceChat, closeSettings });
  latest.current = { primaryBot, openSpaceChat, closeSettings };
  const wanted = useRef(false);
  const focusFor = useRef<string | null>(null);
  const [presses, setPresses] = useState(0);

  useEffect(
    () =>
      onOpenPrimaryShortcut(() => {
        wanted.current = true;
        setPresses((count) => count + 1);
      }),
    [],
  );

  const primaryBotId = primaryBot?.id;
  useEffect(() => {
    const { primaryBot: bot, openSpaceChat: open, closeSettings: close } = latest.current;
    if (!wanted.current || !bot) return;
    wanted.current = false;
    close();
    open(bot.spaceId, `/app/${bot.id}`);
    focusFor.current = bot.id;
  }, [presses, primaryBotId]);

  // Runs after the effect above, so a press on the conversation already shown focuses at once.
  useEffect(() => {
    if (focusFor.current === null || focusFor.current !== activeBotId) return;
    focusFor.current = null;
    // After the frame that mounts this bot's composer and lets a closing dialog give focus back.
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>('[data-testid="composer-bar"] textarea')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [presses, primaryBotId, activeBotId]);
}
