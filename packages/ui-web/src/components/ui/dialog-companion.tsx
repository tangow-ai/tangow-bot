"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";

const TABBABLE =
  'a[href], iframe, :is(button, input, select, textarea):not(:disabled), [tabindex="0"]';

export type OpenDialog = {
  focus: (at?: "start" | "end") => void;
  /** False when the dialog refused, as Settings does while it saves. */
  close: () => boolean;
  /** The dialog's own `data-theme`, absent when it follows the page's. */
  theme: string | undefined;
};

/** The one control an app keeps above its modal dialogs, which tell it when they open. */
export const DialogCompanion = createContext<{
  onOpen: (dialog: OpenDialog) => () => void;
  /** Absent while the control is not shown. */
  focus?: () => void;
} | null>(null);

/** A dialog's last tab stop: it hands focus to the companion, which the modal's trap leaves out. */
export function DialogCompanionStop() {
  const companion = useContext(DialogCompanion);
  const onOpen = companion?.onOpen;
  const stop = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const popup = stop.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    if (!onOpen || !popup) return;
    return onOpen({
      theme: popup.dataset.theme,
      focus: (at) => {
        const last =
          at === "end"
            ? [...popup.querySelectorAll<HTMLElement>(TABBABLE)]
                .filter((element) => element !== stop.current && element.tabIndex >= 0)
                .filter((element) => element.checkVisibility())
                .at(-1)
            : undefined;
        (last ?? popup).focus();
      },
      close: () => {
        flushSync(() => stop.current?.click());
        return !popup.isConnected || !popup.hasAttribute("data-open");
      },
    });
  }, [onOpen]);
  if (!companion) return null;
  return (
    <DialogPrimitive.Close
      ref={stop}
      aria-hidden="true"
      tabIndex={companion.focus ? 0 : -1}
      onFocus={companion.focus}
      className="sr-only"
    />
  );
}
