import type { ProviderDetail } from "../provider-detail";
import { FailureButton, FailureRow } from "./run-failure-line";
import { SystemLine } from "./thread-row";

export type VoiceLineCopy = {
  sentence: string;
  /** The voice could not open, rather than stopped by itself. */
  failed?: boolean;
  /** Opens `connection` in Settings, else the choice of the voice mode service. */
  fix?: { label: string; connection?: ProviderDetail };
};

/** Why the voice ended. The shell announces it, so the line itself stays silent. */
export function VoiceLine({
  line: { sentence, failed, fix },
  onFix,
}: {
  line: VoiceLineCopy;
  onFix?: (connection?: ProviderDetail) => void;
}) {
  const shared = {
    "data-voice-state": true,
    "data-testid": "voice-line",
    className: "text-balance",
  };
  if (!failed) return <SystemLine {...shared}>{sentence}</SystemLine>;
  return (
    <FailureRow {...shared} sentence={sentence}>
      {fix ? (
        <FailureButton
          className="relative after:absolute after:-inset-x-px after:-inset-y-1.75"
          onClick={() => onFix?.(fix.connection)}
        >
          {fix.label}
        </FailureButton>
      ) : null}
    </FailureRow>
  );
}
