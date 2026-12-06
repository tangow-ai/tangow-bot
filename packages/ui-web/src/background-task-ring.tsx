import { backgroundTaskCount } from "@tangow/core";
import { cn } from "./lib/utils.js";

export interface BackgroundTaskRingProps {
  /** How many background tasks run; the digit stops at 9, then reads "9+". */
  count: number;
  /** Fade in and settle: false when the ring is already there as its thread opens. */
  entering?: boolean;
  className?: string;
}

/**
 * The header's sign that a bot's background tasks run: an ink arc turning on an avatar-sized
 * disc, with their count at the centre. It stays ink, never the bot's colour, because the colour
 * is identity and this is a state. Decorative: the button that holds it names the tasks.
 * Reduced motion: the arc holds still and nothing scales.
 */
export function BackgroundTaskRing({ count, entering, className }: BackgroundTaskRingProps) {
  return (
    <span
      aria-hidden="true"
      data-slot="background-task-ring"
      className={cn(
        "relative grid size-8 shrink-0 place-items-center rounded-full bg-avatar-disc text-label font-medium tabular-nums text-foreground",
        entering && "animate-ring-in",
        className,
      )}
    >
      <span className="rk-task-ring absolute inset-0 rounded-full" />
      <span className="relative">{backgroundTaskCount(count)}</span>
    </span>
  );
}
