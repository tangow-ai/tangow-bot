import { Trans, useLingui } from "@lingui/react/macro";
import type { SpaceBot } from "@tangow/contracts";
import { characterById } from "@tangow/contracts";
import { SOUND_FLOOR } from "@tangow/core";
import type { voiceClay } from "@tangow/ui-tokens";
import { voiceArch, voiceWave } from "@tangow/ui-tokens";
import type { OpenDialog } from "@tangow/ui-web";
import { BotAvatar, Button, cn, usePrefersReducedMotion } from "@tangow/ui-web";
import { Mic, MicOff, Volume2, X } from "lucide-react";
import type { KeyboardEvent, Ref } from "react";
import { useLayoutEffect, useRef } from "react";
import { ignoreHeldKey } from "./ignore-held-key";
import type { PanelSize } from "./layout";
import type { LiveVoice } from "./use-voice";
import { useVoiceCard, VoiceCardText } from "./voice-card";
import { focusIfLeftPill, focusIfLost, focusPillIfLost } from "./voice-pill-focus";

export const VOICE_PILL = "rk-voice-pill relative h-capsule gap-3 rounded-full p-0.5";
export const VOICE_PILL_AVATAR = "*:bg-avatar-disc";
export const pillProps = (label: string) => ({
  role: "group",
  "aria-label": label,
  "data-testid": "voice-pill",
});
/** 44 px high for a finger, on what is drawn 32 high. */
export const TALL_TARGET = "relative after:absolute after:inset-x-0 after:-inset-y-1.5";
const PILL_BUTTON =
  "app-no-drag relative size-8 animate-arrive border-0 after:absolute after:-inset-1.5";

const PRESSED_BUTTON = "aria-pressed:bg-primary aria-pressed:text-primary-foreground";

export function DetachedVoicePill({
  voice,
  onReturn,
  onReconnect,
  beside,
  dialog,
  pillRef,
  view = window,
}: {
  /** Null while the voice shows in its own conversation's header, or is hidden. */
  voice: LiveVoice | null;
  onReturn: (bot: SpaceBot) => void;
  onReconnect: () => void;
  beside: PanelSize | null;
  /** The topmost open dialog, which the pill sits above. */
  dialog: OpenDialog | undefined;
  pillRef: Ref<HTMLDivElement>;
  /** The window it is drawn in: this page's stops once another app covers it. */
  view?: Window;
}) {
  const { t } = useLingui();
  const bot = voice?.bot;
  const card = useVoiceCard(voice?.reads, view);
  const asks = voice?.waiting && !voice.reads;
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
        <div className="rk-voice-place @container flex h-header items-start justify-center px-4 pt-3.25">
          <TabStop onFocus={dialog && (() => dialog.focus("end"))} />
          <div
            ref={pillRef}
            {...pillProps(t`Voice`)}
            data-theme={dialog?.theme}
            data-card={card.state}
            onClickCapture={card.holdPress}
            className={cn(
              VOICE_PILL,
              card.state === "open"
                ? "rk-glass-menu bg-surface"
                : dialog
                  ? "rk-glass-list"
                  : "rk-glass-control",
              "app-no-drag rk-voice-grows group/pill pointer-events-auto min-w-0 rounded-pane data-card:overflow-hidden data-[card=open]:rounded-bubble @md:max-w-(--voice-pill)",
            )}
          >
            <div
              data-voice-line
              data-asks={asks || undefined}
              className="flex w-full min-w-0 items-center gap-3 group-data-[card=open]/pill:px-3.5 group-data-[card=open]/pill:pt-2.5 motion-safe:transition-[padding] motion-safe:duration-(--duration-pivot) motion-safe:ease-quiet"
            >
              <button
                type="button"
                onClick={() => onReturn(bot)}
                className={cn(
                  TALL_TARGET,
                  "me-auto flex min-w-0 items-center gap-3 rounded-full @max-md:in-data-asks:-me-1 @max-md:in-data-asks:gap-2",
                )}
              >
                <BotAvatar
                  character={bot.avatarCharacter}
                  status={bot.status}
                  size={32}
                  live
                  className={VOICE_PILL_AVATAR}
                />
                <span className="flex min-w-0 whitespace-pre text-title text-foreground">
                  {asks ? <Trans>{name} is waiting for you</Trans> : name}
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
            {card.text && card.state ? (
              <VoiceCardText
                text={card.text}
                open={card.state === "open"}
                where={bot.name}
                onOpen={() => onReturn(bot)}
              />
            ) : null}
            <span role="status" className="sr-only">
              {card.settled}
            </span>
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
  const name = voice.bot?.name ?? "";
  const paused = voice.phase === "paused";
  const resumes = paused && !repair;
  const closed = voice.phase === "opening" && !voice.resumed;
  return (
    <>
      {/* Once open, one width for every state, so that pausing or failing moves nothing. It gives back
          its spare room before the name is cut, and its bars too on a narrow pill that says the bot
          waits. */}
      {closed ? null : (
        <span
          className={cn(
            "grid min-w-28.75 animate-room-in grid-cols-1 items-center *:col-start-1 *:row-start-1",
            paused && repair ? "shrink-0" : "shrink-9999",
            paused ? "max-md:min-w-26" : "@max-md:in-data-asks:min-w-19",
          )}
        >
          <span className="w-31.75" />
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
              TALL_TARGET,
              "app-no-drag border-0",
              resumes ? "animate-arrive justify-self-end" : "invisible",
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
              className={cn(
                TALL_TARGET,
                "app-no-drag animate-arrive border-0 px-0 text-capsule text-foreground underline decoration-foreground/35 decoration-1 duration-(--duration-hover) ease-quiet hover:decoration-foreground",
              )}
            >
              {repair.label}
            </Button>
          ) : null}
          {paused ? null : (
            <span className="flex items-center gap-3 justify-self-end">
              <VoiceBars
                ready={voice.phase === "on"}
                open={open}
                thinking={voice.thinking}
                clay={
                  voice.speaking || voice.thinking
                    ? characterById(voice.bot?.avatarCharacter).shape
                    : null
                }
                levels={voice.levels}
              />
              <Button
                variant="roundIconSecondary"
                size="roundIcon"
                aria-label={t`Mute ${name}`}
                title={t`Mute ${name}`}
                aria-pressed={voice.silent}
                onClick={voice.toggleSilent}
                onKeyDown={ignoreHeldKey}
                className={cn(PILL_BUTTON, PRESSED_BUTTON)}
              >
                {voice.silent ? (
                  <SilentSpeaker />
                ) : (
                  <Volume2 size={16} strokeWidth={1.8} aria-hidden="true" />
                )}
              </Button>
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
                className={cn(PILL_BUTTON, PRESSED_BUTTON)}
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
        ref={closed ? focusPillIfLost : focusIfLost}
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

/** Filled, without waves: in outline, a struck speaker reads as an "N" at this size. */
function SilentSpeaker() {
  const strike = "M2.6 2.6 21.4 21.4";
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round]"
      aria-hidden="true"
    >
      <path
        className="fill-current"
        transform="translate(1.5 -1.2) scale(1.1)"
        strokeWidth="1.7"
        d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"
      />
      <path d={strike} className="stroke-primary" strokeWidth="4.2" />
      <path d={strike} strokeWidth="2" />
    </svg>
  );
}

function waveHeight(index: number, now: number) {
  const { base, crest, spread, msPerBar, length } = voiceWave;
  const fromCrest = 4 - index - (((now / msPerBar) % length) - 2);
  return base + crest * Math.exp(-((fromCrest / spread) ** 2));
}

function VoiceBars({
  ready,
  open,
  thinking,
  clay,
  levels,
}: {
  ready: boolean;
  open: boolean;
  thinking: boolean;
  /** The bot's clay while it thinks or its voice speaks: the bars are then its own. */
  clay: keyof typeof voiceClay | null;
  levels: LiveVoice["levels"];
}) {
  const barsRef = useRef<HTMLSpanElement>(null);
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const reducedMotion = usePrefersReducedMotion();
  const moving = ready && !reducedMotion;
  useLayoutEffect(() => {
    if (!moving) return;
    const bars = [...(barsRef.current?.children ?? [])] as HTMLElement[];
    // Over other apps the pill has a window of its own, whose frames go on when the page's stop.
    const view = barsRef.current?.ownerDocument.defaultView ?? window;
    // A pill drawn anew where it travels goes on with the wave, on the document's clock.
    let wave = thinkingRef.current ? 1 : 0;
    const { holdMs, holdFadeMs } = voiceWave;
    let drawnAt = view.performance.now();
    let soundAt = Number.NEGATIVE_INFINITY;
    let frame = 0;
    function draw(now: number) {
      const heard = levels();
      const target = thinkingRef.current && heard.length > 0 ? 1 : 0;
      const pace = target > wave ? voiceWave.riseMs : voiceWave.fallMs;
      wave += (target - wave) * (1 - Math.exp(-Math.max(0, now - drawnAt) / pace));
      drawnAt = now;
      if (heard.some((level) => level > SOUND_FLOOR)) soundAt = now;
      const holdLeft = (soundAt + holdMs + holdFadeMs - now) / holdFadeMs;
      const held = heard.length > 0 ? voiceWave.base * Math.min(1, Math.max(0, holdLeft)) : 0;
      bars.forEach((bar, index) => {
        const height = Math.max(heard[index] ?? 0, held, wave * waveHeight(index, now));
        bar.style.height = `${height * 100}%`;
      });
      frame = view.requestAnimationFrame(draw);
    }
    draw(drawnAt);
    return () => {
      view.cancelAnimationFrame(frame);
      for (const bar of bars) bar.style.height = "";
    };
  }, [moving, levels]);
  return (
    <span
      ref={barsRef}
      data-testid="voice-bars"
      aria-hidden="true"
      className={cn(
        "flex h-5 shrink-0 items-center gap-0.75 @max-md:in-data-asks:hidden motion-safe:transition-colors motion-safe:duration-(--duration-arrive) motion-safe:ease-quiet",
        open ? "text-foreground" : "text-muted-foreground",
        !ready && "invisible",
      )}
      style={clay ? { color: `var(--voice-clay-${clay})` } : undefined}
    >
      {voiceArch.map((height, bar) => (
        <span
          // A new bar when the movement stops: the loop it leaves clears the heights it drew.
          key={`${bar}-${moving}`}
          className="min-h-0.75 w-0.75 rounded-full bg-current"
          style={reducedMotion && clay ? { height: `${height * 100}%` } : undefined}
        />
      ))}
    </span>
  );
}
