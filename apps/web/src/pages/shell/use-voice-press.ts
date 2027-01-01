import { useEffect, useState } from "react";

/** Settings may have just changed the service: a press then waits for the status being read. */
export function useVoicePress({
  botId,
  reading,
  press,
}: {
  botId: string | undefined;
  reading: boolean;
  /** What the last status read allows. Undefined while the button is not offered. */
  press: (() => void) | undefined;
}): (() => void) | undefined {
  const [waiting, setWaiting] = useState<string>();
  useEffect(() => {
    if (!waiting || (reading && waiting === botId)) return;
    setWaiting(undefined);
    // Never open the microphone once the person left the conversation or the page.
    if (waiting === botId && document.visibilityState === "visible") press?.();
  }, [waiting, reading, botId]);
  return press && (() => (reading ? setWaiting(botId) : press()));
}
