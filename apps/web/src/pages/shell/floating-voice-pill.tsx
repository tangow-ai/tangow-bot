import type { SpaceBot } from "@tangow/contracts";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { desktopBridge } from "../../lib/desktop";
import type { LiveVoice } from "./use-voice";
import { DetachedVoicePill } from "./voice-pill";

/** Around the pill, for its shadow: what the window adds to its width, and to its height. */
const [ROOM_ACROSS, ROOM_DOWN] = [32, 20];
const ignore = () => undefined;

/**
 * The detached pill again, over the other apps, in a window of the macOS app that this page opens
 * and draws in. The page keeps that window open while a voice is on; the desktop alone knows
 * when another app is in front, and shows it then. The pill is drawn only while it shows.
 */
export function FloatingVoicePill({
  voice,
  afloat,
  onAfloat,
  onReturn,
}: {
  voice: LiveVoice | null;
  /** Its window while the desktop shows it. */
  afloat: Window | null;
  onAfloat: (shown: Window | null) => void;
  onReturn: (bot: SpaceBot) => void;
}) {
  const bridge = desktopBridge()?.voicePill;
  const on = voice !== null && voice.phase !== "paused";
  const [view, setView] = useState<Window | null>(null);
  const [pill, setPill] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!bridge || !on) return;
    let over = false;
    let opened: Window | null = null;
    const stopListening = bridge.onShown((shown) => onAfloat(shown ? opened : null));
    bridge.name().then((name) => {
      if (over) return;
      opened = window.open("about:blank", name);
      setView(opened);
    }, ignore);
    return () => {
      over = true;
      stopListening();
      opened?.close();
      setView(null);
      onAfloat(null);
    };
  }, [bridge, on, onAfloat]);

  useLayoutEffect(() => (view ? dressLikeThisPage(view.document) : undefined), [view]);

  // Observers, timers and frames are the pill window's own: this page's stop once another app covers it.
  useEffect(() => {
    const own = pill?.ownerDocument.defaultView;
    if (!pill || !own) return;
    const observer = new own.ResizeObserver(() => {
      const { width, height } = pill.getBoundingClientRect();
      // A card that opens has its whole room from the start, and is never cut while it grows.
      const [across, down] =
        pill.dataset.card === "open" ? [pill.scrollWidth, pill.scrollHeight] : [0, 0];
      bridge
        ?.resize(Math.max(width, across) + ROOM_ACROSS, Math.max(height, down) + ROOM_DOWN)
        .catch(ignore);
    });
    observer.observe(pill);
    return () => observer.disconnect();
  }, [bridge, pill]);

  if (!bridge || !view || !on || !afloat) return null;
  return createPortal(
    <DetachedVoicePill
      voice={voice}
      view={view}
      onReturn={(bot) => {
        bridge.openApp().then(() => onReturn(bot), ignore);
      }}
      onReconnect={ignore}
      beside={null}
      dialog={undefined}
      pillRef={setPill}
    />,
    view.document.body,
  );
}

/** Gives the blank window this page's styles and theme, and keeps its theme in step. */
function dressLikeThisPage(blank: Document) {
  for (const style of document.querySelectorAll('link[rel="stylesheet"], style'))
    blank.head.append(blank.importNode(style, true));
  const page = document.documentElement;
  const copyTheme = () => {
    for (const { name, value } of page.attributes)
      if (name !== "data-voice-detached") blank.documentElement.setAttribute(name, value);
  };
  copyTheme();
  blank.documentElement.dataset.surface = "voice-pill";
  const observer = new MutationObserver(copyTheme);
  observer.observe(page, { attributeFilter: ["data-theme", "style", "lang", "dir"] });
  return () => observer.disconnect();
}
