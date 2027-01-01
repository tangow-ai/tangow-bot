import { useLingui } from "@lingui/react/macro";
import type { RunFailureKind } from "@tangow/contracts";
import { Button, cn } from "@tangow/ui-web";
import { ChevronRight, CircleX } from "lucide-react";
import type { ComponentProps } from "react";
import { useEffect, useId, useState } from "react";
import { useDebugMode } from "../../lib/debug-mode";
import type { ItemOf } from "../../lib/thread-items";

/** What a failed run says and what its button does, one line each. */
export function useRunFailureCopy() {
  const { t } = useLingui();

  function sentence(failure: RunFailureKind): string {
    switch (failure) {
      case "missing_model":
        return t`No model connected`;
      case "model_sign_in":
        return t`Argh, your sign-in to this model expired`;
      case "model_limit":
        return t`Argh, this model has no usage left`;
      case "model_unavailable":
        return t`Huh, this model isn't available`;
      case "computer":
        return t`Huh, your bot's computer isn't responding`;
      case "provider":
        return t`Huh, the model isn't responding`;
      case "other":
        return t`Huh, your bot stopped partway through`;
    }
  }

  function fixLabel(failure: RunFailureKind): string {
    if (failure === "missing_model") return t`Connect a model`;
    if (failure === "model_sign_in") return t`Sign in again`;
    return t`Change model`;
  }

  return { sentence, fixLabel };
}

/** The cross of a failure, grey once the bot ended another run since. */
export function FailureCross({ settled, className }: { settled?: boolean; className?: string }) {
  return (
    <CircleX
      className={cn(
        "size-4.5 shrink-0 [&>path]:stroke-background",
        settled ? "text-muted-foreground opacity-60" : "text-destructive",
        className,
      )}
      fill="currentColor"
      aria-hidden
    />
  );
}

/** The one thing that repairs a failure, under its sentence. */
export function FailureFix({ failure, onFix }: { failure: RunFailureKind; onFix: () => void }) {
  const copy = useRunFailureCopy();
  return (
    <FailureButton data-testid="run-failure-fix" onClick={onFix}>
      {copy.fixLabel(failure)}
    </FailureButton>
  );
}

export function FailureButton(props: ComponentProps<typeof Button>) {
  return <Button type="button" variant="quickReply" size="quickReply" {...props} />;
}

/** A failure in one line: its cross, its sentence, then what repairs or details it under them. */
export function FailureRow({
  sentence,
  settled,
  cross = true,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { sentence: string; settled?: boolean; cross?: boolean }) {
  return (
    <div className={cn("flex gap-2.5 py-2", className)} {...props}>
      {cross ? <FailureCross settled={settled} className="mt-0.5" /> : null}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
        <p
          className={cn(
            "text-row-name",
            settled ? "text-muted-foreground" : "font-medium text-foreground",
          )}
        >
          {sentence}
        </p>
        {children}
      </div>
    </div>
  );
}

/** Where a run failed: what happened in one line, and the button that repairs it when there is one. */
export function RunFailureLine({
  item,
  settled = false,
  onFix,
}: {
  item: ItemOf<"failure">;
  settled?: boolean;
  onFix?: () => void;
}) {
  const copy = useRunFailureCopy();
  const debug = useDebugMode();
  const error = item.error.trim();
  return (
    <FailureRow
      data-testid="run-failure-line"
      data-settled={settled || undefined}
      sentence={copy.sentence(item.failure)}
      settled={settled}
      // Connecting a first model is a step to take, not a breakdown.
      cross={item.failure !== "missing_model"}
    >
      {onFix && !settled ? <FailureFix failure={item.failure} onFix={onFix} /> : null}
      {debug && error ? <FailureDetails error={error} /> : null}
    </FailureRow>
  );
}

/** Debug mode's original error text, folded until asked for. */
function FailureDetails({ error }: { error: string }) {
  const { t } = useLingui();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    void navigator.clipboard?.writeText(error).then(
      () => setCopied(true),
      () => undefined,
    );
  return (
    <div data-testid="run-failure-details" className="flex w-full flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((current) => !current)}
          className="flex min-h-6 items-center gap-2 text-reasoning text-muted-foreground duration-(--duration-hover) ease-quiet hover:text-foreground"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3 transition-transform duration-(--duration-hover) ease-quiet",
              open && "rotate-90",
            )}
          />
          {t`Details`}
        </button>
        {open ? (
          <button
            type="button"
            onClick={copy}
            className="min-h-6 text-meta font-medium text-foreground duration-(--duration-hover) ease-quiet hover:text-muted-foreground"
          >
            {copied ? t`Copied` : t`Copy`}
          </button>
        ) : null}
      </div>
      {open ? (
        <div
          id={panelId}
          className="overflow-hidden rounded-card border border-option-ring bg-muted dark:border-border"
        >
          <pre
            dir="ltr"
            className="rk-scroll max-h-59 scroll-fade-b overflow-y-auto px-4 py-3.5 font-mono text-mono wrap-anywhere whitespace-pre-wrap text-foreground"
          >
            {error}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
