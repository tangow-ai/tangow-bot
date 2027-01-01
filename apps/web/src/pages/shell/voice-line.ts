import { useLingui } from "@lingui/react/macro";
import type { Voice } from "./use-voice";

export function useVoiceLineText(line: Voice["line"]): string | undefined {
  const { t } = useLingui();
  switch (line?.end) {
    case "idle":
      return t`Voice stopped after 2 minutes without speech.`;
    case "limit":
      return t`Voice stopped after 30 minutes.`;
  }
}
