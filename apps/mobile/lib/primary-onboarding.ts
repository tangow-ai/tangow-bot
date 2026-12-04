import type { IntegrationSetupState } from "@tangow/contracts";
import type { MobileMe } from "./api";
import { rpc, selectSpace } from "./api";

/** The primary bot whose focus card waits for a model, once onboarding was opened this session. */
let waitingBotId: string | null = null;

/**
 * Onboarding happens in the personal space, where the primary bot lives. While it is due, the
 * model step opens once, there; once a model is saved, the primary bot asks what to focus on.
 */
export async function followOnboarding(me: MobileMe, openModelStep: () => void): Promise<void> {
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
  openModelStep();
}

/**
 * The model step is done: the primary bot asks what to focus on now rather than when home next
 * looks. Best effort, since the card is idempotent and home asks again if this fails.
 */
export async function finishOnboarding(me: MobileMe | null | undefined): Promise<void> {
  const botId = me?.primaryBotId;
  if (!botId) return;
  try {
    await rpc("onboarding/promptFocus", { botId });
    if (waitingBotId === botId) waitingBotId = null;
  } catch {}
}

/** Where a new account goes once it has a model: the server's integrations first, when due. */
export async function pathAfterModel(): Promise<"/integration-setup" | "/"> {
  const setup = await rpc<IntegrationSetupState>("integrationSetup/get").catch(() => null);
  return setup?.needsSetup ? "/integration-setup" : "/";
}
