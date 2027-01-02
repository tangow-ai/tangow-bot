import { Trans } from "@lingui/react/macro";
import type { VoiceCatalogEntry } from "@tangow/contracts";

export function VoiceProviderUses({ entry }: { entry: VoiceCatalogEntry }) {
  if (entry.synthesize === false) return <Trans>Voice mode</Trans>;
  return entry.transcribe ? (
    <Trans>Dictation and read aloud</Trans>
  ) : (
    <Trans>Read aloud only</Trans>
  );
}
