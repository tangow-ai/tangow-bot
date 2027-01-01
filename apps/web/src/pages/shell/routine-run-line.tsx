import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { RoutineItem } from "@tangow/core";
import { failureSinceLabel } from "@tangow/core";
import { useRoutineCopy } from "../bot-page/routine-copy";
import { FailureCross, FailureFix } from "./run-failure-line";

export function RoutineFailureLine({
  item,
  count: failures,
  since: firstAt,
  settled = false,
  onFix,
  onOpen,
}: {
  item: RoutineItem;
  count: number;
  since: string;
  /** The bot ended another run since. */
  settled?: boolean;
  onFix?: () => void;
  onOpen: () => void;
}) {
  const { i18n, t } = useLingui();
  const copy = useRoutineCopy();
  const failure = item.finished?.failure ?? null;
  const reason = copy.failureReason(failure);
  const since = failures > 1 ? failureSinceLabel(firstAt, item.ts, i18n.locale || "en") : "";
  const count =
    failures > 1
      ? plural(failures, {
          one: `# failure since ${since}`,
          other: `# failures since ${since}`,
        })
      : null;
  const line = (
    <button
      type="button"
      data-testid="routine-run-line"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="-mx-2 flex min-h-11 w-full items-start gap-2.5 rounded-row px-2 py-3 text-start duration-(--duration-hover) ease-quiet hover:bg-accent"
    >
      <FailureCross settled={settled} className="mt-0.5" />
      {/* The count goes under the reason rather than squeeze it. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span
          className="max-w-full shrink-0 grow text-row-name font-medium text-foreground"
          dir="auto"
        >
          {item.name}
          {reason ? (
            <span className="font-normal text-muted-foreground"> · {reason}</span>
          ) : (
            <span className="sr-only">, {t`Failed`}</span>
          )}
        </span>
        {count ? (
          <span className="shrink-0 text-time tabular-nums text-muted-foreground">{count}</span>
        ) : null}
      </span>
    </button>
  );
  if (!failure || !onFix || settled) return line;
  return (
    <div>
      {line}
      {/* Under the routine's name, past the cross and its gap. */}
      <div className="ps-7 pb-2">
        <FailureFix failure={failure} onFix={onFix} />
      </div>
    </div>
  );
}
