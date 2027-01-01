import { useEffect, useState } from "react";

/** Settings may have just changed the service: a press then waits for the status being read. */
export function useVoicePress({
  botId,
  reading,
  covered,
  press,
}: {
  botId: string | undefined;
  reading: boolean;
  /** A dialog or a panel hides the conversation. */
  covered: boolean;
  /** What the last status read allows. Undefined while the button is not offered. */
  press: (() => void) | undefined;
}): (() => void) | undefined {
  const [waiting, setWaiting] = useState<string>();
  useEffect(() => {
    const left = waiting !== botId || covered;
    if (!waiting || (reading && !left)) return;
    setWaiting(undefined);
    // Never open the microphone once the person left the conversation, covered it or left the page.
    if (!left && document.visibilityState === "visible" && document.hasFocus()) press?.();
  }, [waiting, reading, botId, covered]);
  return press && (() => (reading ? setWaiting(botId) : press()));
}
