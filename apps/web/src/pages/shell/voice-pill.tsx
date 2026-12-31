import { useLingui } from "@lingui/react/macro";
import { Button, cn, usePrefersReducedMotion } from "@tangow/ui-web";
import { Mic, MicOff, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { LiveVoice } from "./use-voice";

const BARS = ["a", "b", "c", "d", "e"];
const PILL_BUTTON =
  "app-no-drag relative size-8 animate-arrive border-0 after:absolute after:-inset-1.5";

export function VoiceControls({
  voice,
  onResume,
  resumeDisabled,
}: {
  voice: LiveVoice;
  onResume?: () => void;
  resumeDisabled?: boolean;
}) {
  const { t } = useLingui();
  const open = voice.microphone === "open";
  return (
    <>
      {voice.phase === "paused" ? (
        <Button
          variant="capsule"
          size="quickReply"
          disabled={resumeDisabled}
          onClick={onResume}
          className="app-no-drag relative animate-arrive border-0 after:absolute after:inset-x-0 after:-inset-y-1.5"
        >
          {t`Resume`}
        </Button>
      ) : (
        <>
          <VoiceBars ready={voice.phase === "on"} open={open} levels={voice.levels} />
          <Button
            autoFocus
            variant="roundIconSecondary"
            size="roundIcon"
            aria-label={t`Mute microphone`}
            aria-pressed={!open}
            disabled={voice.microphone === "held"}
            focusableWhenDisabled
            onClick={voice.toggleMicrophone}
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
        </>
      )}
      <Button
        autoFocus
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

function VoiceBars({
  ready,
  open,
  levels,
}: {
  ready: boolean;
  open: boolean;
  levels: LiveVoice["levels"];
}) {
  const barsRef = useRef<HTMLSpanElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const moving = ready && open && !reducedMotion;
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
        "flex h-5 shrink-0 items-center gap-0.75",
        open ? "text-foreground" : "text-muted-foreground",
        !ready && "invisible",
      )}
    >
      {BARS.map((bar) => (
        <span key={bar} className="min-h-0.75 w-0.75 rounded-full bg-current" />
      ))}
    </span>
  );
}
