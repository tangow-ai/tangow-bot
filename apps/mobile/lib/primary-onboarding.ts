import type { MobileMe } from "./api";
import { rpc, selectSpace } from "./api";

/** The primary bot whose focus card waits for a model, once onboarding was opened this session. */
let waitingBotId: string | null = null;

/**
 * Onboarding happens in the personal space, where the primary bot lives. While it is due, the
 * model settings open once, there; once a model is saved, the primary bot asks what to focus on.
 */
export async function followOnboarding(me: MobileMe, openModelSettings: () => void): Promise<void> {
  const botId = me.primaryBotId;
  const spaceId = me.primarySpaceId;
  if (!botId || !spaceId) return;
  if (!me.needsOnboarding) {
    if (waitingBotId !== botId) return;
    // The card is idempotent on the server: clear the marker only once it is there.
    await rpc("onboarding/promptFocus", { botId });
    waitingBotId = null;
    return;
  }
  if (waitingBotId === botId) return;
  if (spaceId !== me.spaceId && !(await selectSpace(spaceId))) return;
  waitingBotId = botId;
  openModelSettings();
}
