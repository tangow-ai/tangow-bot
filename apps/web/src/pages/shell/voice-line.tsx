import type { ProviderDetail } from "../provider-detail";
import { FailureButton, FailureRow } from "./run-failure-line";
import { SystemLine } from "./thread-row";

export type VoiceFix = ProviderDetail | "voiceSettings" | "microphoneSettings";

export type VoiceLineCopy = {
  sentence: string;
  /** The voice could not open, rather than stopped by itself. */
  failed?: boolean;
  fix?: { label: string; opens: VoiceFix };
};

/** Why the voice ended. The shell announces it, so the line itself stays silent. */
export function VoiceLine({
  line: { sentence, failed, fix },
  onFix,
}: {
  line: VoiceLineCopy;
  onFix?: (opens: VoiceFix) => void;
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
          onClick={() => onFix?.(fix.opens)}
        >
          {fix.label}
        </FailureButton>
      ) : null}
    </FailureRow>
  );
}
