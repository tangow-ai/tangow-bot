import type { AvatarCharacterId, ComputerMode } from "@tangow/contracts";
import { normalizeCreateBotProfile } from "@tangow/contracts";
import type { Dispatch, SetStateAction } from "react";
import type { NavigateFunction } from "react-router-dom";
import { rpc } from "../../lib/rpc";
import type { GroupInput } from "../GroupPanel";
import type { Panel } from "./layout";
import type { Roster } from "./use-roster";

/**
 * Creates a bot or a group and opens it. A new bot then asks what to focus on.
 */
export function useCreateChat({
  roster,
  navigate,
  setPanel,
}: {
  roster: Roster;
  navigate: NavigateFunction;
  setPanel: Dispatch<SetStateAction<Panel>>;
}) {
  const { setBots, setGroups, refreshBots } = roster;

  async function createGroup(input: GroupInput) {
    const group = await rpc.groups.create(input);
    setGroups((current) =>
      current.some((item) => item.id === group.id) ? current : [group, ...current],
    );
    navigate(`/app/g/${group.id}`);
    setPanel(null);
    await refreshBots().catch(() => undefined);
  }

  async function createBot(input: {
    name: string;
    title: string;
    description: string;
    avatarCharacter: AvatarCharacterId;
    computerMode: ComputerMode;
  }) {
    const bot = await rpc.bots.create({
      ...normalizeCreateBotProfile(input),
      notifyOnFinish: true,
      avatarCharacter: input.avatarCharacter,
      computerMode: input.computerMode,
    });
    setBots((current) =>
      current.some((item) => item.id === bot.id) ? current : [bot, ...current],
    );
    navigate(`/app/${bot.id}`);
    setPanel(null);
    await rpc.onboarding
      .start({ botId: bot.id })
      .then(() => rpc.onboarding.promptFocus({ botId: bot.id }))
      .catch(() => undefined);
    await refreshBots().catch(() => undefined);
  }

  return { createBot, createGroup };
}
