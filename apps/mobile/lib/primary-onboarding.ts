import type {
  AvatarCharacterId,
  Bot,
  IntegrationSetupState,
  ThreadMessagePage,
} from "@tangow/contracts";
import { characterById, PRIMARY_BOT_SPAWN_KEY } from "@tangow/contracts";
import { motion } from "@tangow/ui-tokens";
import type { router } from "expo-router";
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

/** The bot's name as sent: what was typed, or the character's own name when that is empty. */
export const firstBotName = (typed: string | null, character: AvatarCharacterId) =>
  typed?.trim() || characterById(character).name;

/** The choice dresses the primary bot, held one cycle of the screen's dots however fast it lands. */
export async function dressPrimaryBot(
  botId: string,
  name: string,
  avatarCharacter: AvatarCharacterId,
): Promise<void> {
  await Promise.all([
    rpc("bots/update", { botId, name, avatarCharacter }),
    new Promise((resolve) => setTimeout(resolve, motion.dots)),
  ]);
}

type Navigation = Pick<typeof router, "replace" | "dismissTo" | "push">;

/**
 * Where the steps end. The primary bot is chosen only on first arrival: the one Tangow made at
 * sign-up, untouched, with an empty thread. Anything else opens straight away.
 */
export async function leaveOnboarding(
  botId: string | null | undefined,
  router: Navigation,
): Promise<void> {
  const bot = botId
    ? await Promise.all([
        rpc<Bot>("bots/get", { botId }),
        rpc<ThreadMessagePage>("threads/messages", { botId }),
      ]).then(
        ([found, thread]) => ({ found, empty: thread.entries.length === 0 }),
        () => null,
      )
    : null;
  if (bot?.found.spawnKey === PRIMARY_BOT_SPAWN_KEY && bot.empty)
    router.replace({ pathname: "/first-bot", params: { botId } });
  else await finishOnboarding(botId, router, bot?.found.name);
}

/**
 * The steps are over: the primary bot starts and asks what to focus on, then the server's
 * integrations open first when due, else the bot's thread over home.
 */
export async function finishOnboarding(
  botId: string | null | undefined,
  router: Navigation,
  name?: string,
): Promise<void> {
  if (botId) {
    const started = await rpc("onboarding/start", { botId }).then(
      () => true,
      () => false,
    );
    // A bot that did not start gets no focus card; the card itself is idempotent on the server.
    if (started) await rpc("onboarding/promptFocus", { botId }).catch(() => undefined);
  }
  waitingBotId = null;
  const path = await pathAfterModel();
  if (path === "/integration-setup" || !botId) router.dismissTo(path);
  else {
    router.dismissTo("/");
    router.push({ pathname: "/thread", params: { botId, name } });
  }
}

/** Where a new account goes once it has a model: the server's integrations first, when due. */
export async function pathAfterModel(): Promise<"/integration-setup" | "/"> {
  const setup = await rpc<IntegrationSetupState>("integrationSetup/get").catch(() => null);
  return setup?.needsSetup ? "/integration-setup" : "/";
}
