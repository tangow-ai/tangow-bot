import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { StepCall, StepsBlock } from "@tangow/core";
import { stepCalls } from "@tangow/core";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  formatShortDuration,
  ReasoningDisclosure,
} from "@tangow/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";
import type { SessionViewTarget } from "../lib/thread-items";

/**
 * A line per tool call, each opening its input and output in a dialog, or a helper's own session
 * when `onOpenSession` can show it. `lines` go in the disclosure, `detail` beside it.
 */
export function useStepCalls(
  calls: readonly StepCall[],
  onOpenSession?: (target: SessionViewTarget) => void,
): { lines: ReactNode[]; detail: ReactNode } {
  const { t } = useLingui();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const openCall = openIndex === null ? undefined : calls[openIndex];
  const lines = calls.map((call, i) => (
    <button
      key={i}
      type="button"
      onClick={() => {
        const { sessionId, name } = call;
        if (sessionId && onOpenSession) onOpenSession({ kind: "session", sessionId, title: name });
        else setOpenIndex(i);
      }}
      className="self-start text-start duration-(--duration-hover) ease-quiet hover:text-foreground"
      dir="auto"
    >
      {call.name}
    </button>
  ));
  const detail = (
    <Dialog
      open={openCall !== undefined}
      onOpenChange={(open) => {
        if (!open) setOpenIndex(null);
      }}
    >
      <DialogContent
        data-testid="agent-steps-detail"
        className="rk-scroll block max-h-[calc(100%-2rem)] w-[720px] overflow-y-auto overscroll-contain rounded-block p-6 sm:max-h-[calc(100%-5rem)] sm:max-w-[calc(100%-5rem)]"
      >
        <DialogTitle className="text-title font-medium text-foreground" dir="auto">
          {openCall?.name ?? ""}
        </DialogTitle>
        {openCall ? (
          openCall.input || openCall.output ? (
            <>
              <StepPayload label={t`Input`} value={openCall.input} />
              <StepPayload label={t`Output`} value={openCall.output} />
            </>
          ) : (
            <p className="mt-3 text-label text-muted-foreground/80">
              <Trans>This call ran before step details were recorded.</Trans>
            </p>
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
  return { lines, detail };
}

/**
 * How long the bot thought and what it did, folded away; each step opens its detail popin, and a
 * helper's step opens the helper's own session.
 */
export function AgentSteps({
  block,
  live = false,
  onOpenSession,
}: {
  block: StepsBlock;
  live?: boolean;
  onOpenSession?: (target: SessionViewTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const calls = stepCalls(block);
  const { lines, detail } = useStepCalls(calls, onOpenSession);
  if (calls.length === 0) return null;
  const stepCount = calls.length;
  const duration = block.durationMs === undefined ? null : formatShortDuration(block.durationMs);
  return (
    <div className="mb-1.5">
      <ReasoningDisclosure
        open={expanded}
        onToggle={() => setExpanded((open) => !open)}
        live={live}
        toggleProps={{ "data-testid": "agent-steps-toggle" }}
        summary={
          duration === null ? (
            <Plural value={stepCount} one="# step" other="# steps" />
          ) : (
            <Trans>
              Thought for {duration} · <Plural value={stepCount} one="# step" other="# steps" />
            </Trans>
          )
        }
      >
        {lines}
      </ReasoningDisclosure>
      {detail}
    </div>
  );
}

function StepPayload({ label, value }: { label: string; value: string }) {
  const { t } = useLingui();
  return (
    <div className="mt-3">
      <p className="text-label text-muted-foreground/80">{label}</p>
      <pre className="rk-scroll mt-1 max-h-64 overflow-auto rounded-row bg-muted px-3 py-2 text-mono leading-[1.5] whitespace-pre-wrap text-foreground/90">
        <code>{value || t`(empty)`}</code>
      </pre>
    </div>
  );
}
