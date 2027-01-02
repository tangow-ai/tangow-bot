import { useLingui } from "@lingui/react/macro";
import { WORDS_SETTLE_MS } from "@tangow/core";
import { motion } from "@tangow/ui-tokens";
import { cn } from "@tangow/ui-web";
import type { MouseEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const LINE = 22;
const MOST_LINES = 6;
/** What the card adds to the pill around its text: the first line sits lower in it. */
const ROW_DROP = 14;

/** The voice's pill, drawn in `view`, as the card that shows `text`, and as it closes on it. */
export function useVoiceCard(text: string | undefined, view: Window) {
  const [kept, setKept] = useState(text);
  const [settled, setSettled] = useState("");
  const open = Boolean(text);
  const wasOpen = useRef(false);
  const stillAt = useRef(0);
  if (text && text !== kept) setKept(text);
  useLayoutEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    stillAt.current = performance.now() + motion.pivot;
  }, [open]);
  useEffect(() => {
    if (open) return;
    const timer = view.setTimeout(() => setKept(undefined), motion.pivot);
    return () => view.clearTimeout(timer);
  }, [open, view]);
  useEffect(() => {
    if (!text) return setSettled("");
    const timer = view.setTimeout(() => setSettled(text), WORDS_SETTLE_MS);
    return () => view.clearTimeout(timer);
  }, [text, view]);
  return {
    text: text ?? kept,
    state: open ? ("open" as const) : kept ? ("closing" as const) : undefined,
    settled,
    /** The buttons move under the pointer: a press meant for one could reach another. */
    holdPress: (event: MouseEvent) => {
      if (event.detail === 0 || performance.now() >= stillAt.current) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

/** What the voice says or asks, under the pill's first line. The page makes room for it. */
export function VoiceCardText({
  text,
  open,
  where,
  onOpen,
}: {
  text: string;
  open: boolean;
  where: string;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const areaRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const [area, words] = [areaRef.current, textRef.current];
    if (!open || !area || !words) return;
    // The pill may be drawn in a window of its own, which copies the style of this page's root.
    const { body, defaultView } = area.ownerDocument;
    const page = body.style;
    const measure = () => {
      setLong(words.scrollHeight > MOST_LINES * LINE);
      page.setProperty("--voice-card", `${area.offsetHeight + ROW_DROP}px`);
    };
    measure();
    const resized = new (defaultView ?? window).ResizeObserver(measure);
    resized.observe(area);
    resized.observe(words);
    return () => {
      resized.disconnect();
      page.removeProperty("--voice-card");
    };
  }, [open]);
  return (
    <div ref={areaRef} data-voice-text className="rk-voice-text px-3.5 pt-1.5 pb-3">
      <p
        ref={textRef}
        dir="auto"
        className={cn(
          "text-working leading-5.5 wrap-anywhere whitespace-pre-line text-foreground",
          long && "line-clamp-5",
        )}
      >
        {text}
      </p>
      {long ? (
        <button
          type="button"
          onClick={onOpen}
          className="-mb-2.5 block h-11 max-w-full truncate text-working font-medium text-foreground underline decoration-foreground/35 decoration-1 underline-offset-4 duration-(--duration-hover) ease-quiet hover:decoration-foreground"
        >
          {t`Open the conversation with ${where}`}
        </button>
      ) : null}
    </div>
  );
}
