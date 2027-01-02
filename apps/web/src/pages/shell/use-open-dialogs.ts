import type { OpenDialog } from "@tangow/ui-web";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";

/** The dialogs open over the shell, the topmost last, and the way from one to the voice's pill. */
export function useOpenDialogs() {
  const [open, setOpen] = useState<readonly OpenDialog[]>([]);
  const [pillShown, setPillShown] = useState(false);
  const pill = useRef<HTMLElement>(null);
  const pillRef = useCallback((element: HTMLElement | null) => {
    pill.current = element;
    setPillShown(element !== null);
  }, []);
  const onOpen = useCallback((dialog: OpenDialog) => {
    setOpen((current) => [...current, dialog]);
    return () => setOpen((current) => current.filter((item) => item !== dialog));
  }, []);
  const companion = useMemo(
    () => ({
      onOpen,
      focus: pillShown ? () => pill.current?.querySelector("button")?.focus() : undefined,
    }),
    [onOpen, pillShown],
  );
  return {
    top: open.at(-1),
    companion,
    pillRef,
    /** False as soon as one refuses: those under it stay open. */
    closeAll: () => open.toReversed().every((dialog) => dialog.close()),
  };
}

function onFullscreenChange(changed: () => void) {
  document.addEventListener("fullscreenchange", changed);
  return () => document.removeEventListener("fullscreenchange", changed);
}

/** A widget or a video the browser shows alone, above anything the page can draw. */
export function useFullscreenElement() {
  return useSyncExternalStore(onFullscreenChange, () => Boolean(document.fullscreenElement));
}
