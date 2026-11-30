import type { MobileMe, MobileSpace } from "./api";
import { rpc, selectSpace } from "./api";

/** The primary bot whose focus card waits for a model, once onboarding was opened this session. */
let waitingBotId: string | null = null;

/**
 * Onboarding happens in the personal space, where the primary bot lives. While it is due, the
 * model settings open once, there; once a model is saved, the primary bot asks what to focus on.
 */
export async function followOnboarding(
  me: MobileMe,
  spaces: MobileSpace[],
  openModelSettings: () => void,
): Promise<void> {
  const botId = me.primaryBotId;
  if (!botId) return;
  if (!me.needsOnboarding) {
    if (waitingBotId !== botId) return;
    waitingBotId = null;
    await rpc("onboarding/promptFocus", { botId }).catch(() => undefined);
    return;
  }
  if (waitingBotId) return;
  const personal = spaces.find((space) => space.bots.some((bot) => bot.id === botId));
  if (personal && personal.id !== me.spaceId && !(await selectSpace(personal.id))) return;
  waitingBotId = botId;
  openModelSettings();
}
