import { Trans, useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@tangow/contracts";
import { characterById } from "@tangow/contracts";
import type { voiceClay } from "@tangow/ui-tokens";
import type { OpenDialog } from "@tangow/ui-web";
import { BotAvatar, Button, cn, usePrefersReducedMotion } from "@tangow/ui-web";
import { Mic, MicOff, X } from "lucide-react";
import type { KeyboardEvent, Ref } from "react";
import { useEffect, useRef } from "react";
import { ignoreHeldKey } from "./ignore-held-key";
import type { PanelSize } from "./layout";
import type { LiveVoice } from "./use-voice";

const BARS = ["a", "b", "c", "d", "e"];
export const VOICE_PILL = "rk-voice-pill relative h-capsule gap-3 rounded-full p-0.5";
export const VOICE_PILL_AVATAR = "*:bg-avatar-disc";
const PILL_BUTTON =
  "app-no-drag relative size-8 animate-arrive border-0 after:absolute after:-inset-1.5";

function focusIfLost(element: HTMLElement | null) {
  if (document.activeElement === document.body) element?.focus();
}

let focusWasInPill = false;
function notePillFocus({ target }: Event) {
  focusWasInPill = target instanceof Element && target.closest(".rk-voice-pill") !== null;
}
if (typeof document !== "undefined") {
  document.addEventListener("focusin", notePillFocus);
  document.addEventListener("pointerdown", notePillFocus, true);
}

/** Space on "Resume" opens the microphone: it only takes a focus the pill already had. */
function focusIfLeftPill(element: HTMLElement | null) {
  if (focusWasInPill) focusIfLost(element);
}

export function DetachedVoicePill({
  voice,
  onReturn,
  onReconnect,
  beside,
  dialog,
  pillRef,
}: {
  /** Null while the voice shows in its own conversation's header, or is hidden. */
  voice: LiveVoice | null;
  onReturn: (bot: SpaceBot) => void;
  onReconnect: () => void;
  beside: PanelSize | null;
  /** The topmost open dialog, which the pill sits above. */
  dialog: OpenDialog | undefined;
  pillRef: Ref<HTMLDivElement>;
}) {
  const { t } = useLingui();
  const bot = voice?.bot;
  const name = (
    <span className="rk-voice-name" dir="auto">
      {bot?.name}
    </span>
  );
  function repair(): VoiceRepair | undefined {
    switch (voice?.failure) {
      case undefined:
        return undefined;
      case "refused":
        return { label: t`Reconnect`, onClick: onReconnect };
      case "unavailable":
        return { label: t`Try again`, onClick: voice.resume };
      case "quota":
      case "blocked":
      case "noMicrophone":
        return { label: t`See why`, onClick: () => bot && onReturn(bot) };
    }
  }
  // Otherwise the panel behind the dialog hears Escape first, and closes with it.
  function closeDialog(event: KeyboardEvent) {
    if (event.key !== "Escape" || !dialog) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.focus();
    dialog.close();
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears Escape from the pill's own buttons.
    <div
      // A dialog hides the rest of the page from assistive tech, but never a live region.
      aria-live="off"
      onKeyDown={closeDialog}
      className={cn(
        "pointer-events-none inset-0",
        // Without `rk-voice-room` it stays on the row under the header, which dialogs leave free.
        dialog ? "fixed z-60" : "rk-voice-room absolute z-45",
        !dialog && beside && "lg:pe-panel",
        !dialog && beside === "wide" && "xl:pe-panel-wide",
      )}
    >
      {voice && bot ? (
        <div className="rk-voice-place @container flex h-header items-center justify-center px-4 pt-1.5">
          <TabStop onFocus={dialog && (() => dialog.focus("end"))} />
          <div
            ref={pillRef}
            data-testid="voice-pill"
            data-theme={dialog?.theme}
            className={cn(
              VOICE_PILL,
              dialog ? "rk-glass-list" : "rk-glass-control",
              "app-no-drag pointer-events-auto flex min-w-0 items-center motion-safe:transition-[background-color,box-shadow] motion-safe:duration-(--duration-arrive) motion-safe:ease-quiet @md:max-w-(--voice-pill)",
            )}
          >
            <button
              type="button"
              onClick={() => onReturn(bot)}
              className="flex min-w-0 items-center gap-3 rounded-full"
            >
              <BotAvatar
                character={bot.avatarCharacter}
                status={bot.status}
                size={32}
                live
                className={VOICE_PILL_AVATAR}
              />
              <span className="flex min-w-0 whitespace-pre text-title text-foreground">
                {voice.waiting ? <Trans>{name} is waiting for you</Trans> : name}
              </span>
            </button>
            <VoiceControls
              voice={{
                ...voice,
                end: () => {
                  dialog?.focus();
                  voice.end();
                },
              }}
              onResume={voice.resume}
              repair={repair()}
            />
          </div>
          <TabStop onFocus={dialog && (() => dialog.focus())} />
        </div>
      ) : null}
    </div>
  );
}

/** Around the pill while a dialog is open: Tab goes back to it, never to the page behind. */
function TabStop({ onFocus }: { onFocus: (() => void) | undefined }) {
  return onFocus ? (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: it only hands focus on, as Base UI's guards do.
    <button type="button" aria-hidden="true" onFocus={onFocus} className="sr-only" />
  ) : null;
}

type VoiceRepair = { label: string; onClick: () => void };

export function VoiceControls({
  voice,
  onResume,
  resumeDisabled,
  repair,
}: {
  voice: LiveVoice;
  onResume?: () => void;
  resumeDisabled?: boolean;
  /** What to do about a voice that could not resume, in the place of "Resume". */
  repair?: VoiceRepair;
}) {
  const { t } = useLingui();
  const open = voice.microphone === "open";
  const paused = voice.phase === "paused";
  const resumes = paused && !repair;
  const closed = voice.phase === "opening" && !voice.resumed;
  return (
    <>
      <VoiceArc shown={voice.arc} />
      {/* Once open, one width for every state, so that pausing or failing moves nothing. Listening
          gives back what only "Resume" needs before the name is cut. */}
      {closed ? null : (
        <span
          className={cn(
            "grid min-w-17.75 animate-room-in grid-cols-1 items-center *:col-start-1 *:row-start-1",
            paused ? "shrink-0" : "shrink-9999",
          )}
        >
          <Button
            key={resumes ? "resume" : "room"}
            ref={resumes ? focusIfLeftPill : undefined}
            variant="capsule"
            size="quickReply"
            aria-hidden={!resumes}
            disabled={!resumes || resumeDisabled}
            onClick={onResume}
            onKeyDown={ignoreHeldKey}
            className={cn(
              "app-no-drag relative border-0 after:absolute after:inset-x-0 after:-inset-y-1.5",
              resumes ? "animate-arrive" : "invisible",
            )}
          >
            {t`Resume`}
          </Button>
          {paused && repair ? (
            <Button
              ref={focusIfLeftPill}
              variant="link"
              size="quickReply"
              onClick={repair.onClick}
              onKeyDown={ignoreHeldKey}
              className="app-no-drag relative animate-arrive border-0 px-0 text-capsule text-foreground underline decoration-foreground/35 decoration-1 duration-(--duration-hover) ease-quiet after:absolute after:inset-x-0 after:-inset-y-1.5 hover:decoration-foreground"
            >
              {repair.label}
            </Button>
          ) : null}
          {paused ? null : (
            <span className="flex items-center gap-3 justify-self-end">
              <VoiceBars
                ready={voice.phase === "on"}
                open={open}
                clay={voice.speaking ? characterById(voice.bot?.avatarCharacter).shape : null}
                levels={voice.levels}
              />
              <Button
                ref={focusIfLost}
                variant="roundIconSecondary"
                size="roundIcon"
                aria-label={t`Mute microphone`}
                aria-pressed={!open}
                disabled={voice.microphone === "held"}
                focusableWhenDisabled
                onClick={voice.toggleMicrophone}
                onKeyDown={ignoreHeldKey}
                className={cn(
                  PILL_BUTTON,
                  "aria-pressed:bg-primary aria-pressed:text-primary-foreground",
                )}
              >
                {open ? (
                  <Mic size={16} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <MicOff size={16} strokeWidth={1.8} aria-hidden="true" />
                )}
              </Button>
            </span>
          )}
        </span>
      )}
      <Button
        ref={closed ? undefined : focusIfLost}
        variant="roundIconSecondary"
        size="roundIcon"
        aria-label={t`End voice`}
        onClick={voice.end}
        className={PILL_BUTTON}
      >
        <X size={16} strokeWidth={1.8} aria-hidden="true" />
      </Button>
    </>
  );
}

/** Every pill is drawn anew where it travels: one clock keeps their arcs at the same angle. */
function keepAngle(arc: Element | null) {
  for (const lap of arc?.getAnimations?.() ?? []) lap.startTime = 0;
}

const ARC = { pathLength: 100, strokeDasharray: "28 72", strokeDashoffset: 14 };

function VoiceArc({ shown }: { shown: boolean }) {
  return (
    <svg
      ref={keepAngle}
      viewBox="0 0 34 34"
      data-testid="voice-arc"
      aria-hidden="true"
      className={cn(
        "rk-voice-arc pointer-events-none absolute start-px top-px size-8.5 fill-none stroke-2 motion-safe:transition-[opacity,visibility] motion-safe:duration-(--duration-arrive) motion-safe:ease-quiet",
        !shown && "invisible opacity-0",
      )}
    >
      <circle cx="17" cy="17" r="16" className="stroke-foreground/14" />
      {/* A line of the glass's tone parts the arc from a head as dark, or as pale, as it is. */}
      <circle cx="17" cy="17" r="15" className="stroke-card" {...ARC} />
      <circle cx="17" cy="17" r="16" strokeLinecap="round" className="stroke-foreground" {...ARC} />
    </svg>
  );
}

function VoiceBars({
  ready,
  open,
  clay,
  levels,
}: {
  ready: boolean;
  open: boolean;
  /** The bot's clay while its voice speaks: the bars are then its own. */
  clay: keyof typeof voiceClay | null;
  levels: LiveVoice["levels"];
}) {
  const barsRef = useRef<HTMLSpanElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const moving = ready && (open || clay !== null) && !reducedMotion;
  useEffect(() => {
    if (!moving) return;
    const bars = [...(barsRef.current?.children ?? [])] as HTMLElement[];
    let frame = requestAnimationFrame(function draw() {
      const heard = levels();
      bars.forEach((bar, index) => {
        bar.style.height = `${(heard[index] ?? 0) * 100}%`;
      });
      frame = requestAnimationFrame(draw);
    });
    return () => {
      cancelAnimationFrame(frame);
      for (const bar of bars) bar.style.height = "";
    };
  }, [moving, levels]);
  return (
    <span
      ref={barsRef}
      data-testid="voice-bars"
      aria-hidden="true"
      className={cn(
        "flex h-5 shrink-0 items-center gap-0.75 motion-safe:transition-colors motion-safe:duration-(--duration-arrive) motion-safe:ease-quiet",
        open ? "text-foreground" : "text-muted-foreground",
        !ready && "invisible",
      )}
      style={clay ? { color: `var(--voice-clay-${clay})` } : undefined}
    >
      {BARS.map((bar) => (
        <span key={bar} className="min-h-0.75 w-0.75 rounded-full bg-current" />
      ))}
    </span>
  );
}
