import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import { characterById } from "@tangow/contracts";
import { groupBotsForSidebar, isWorkingStatus } from "@tangow/core";
import { unwrap, wire } from "./wire.js";

export * from "./conversation.js";
export * from "./face.js";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;
type Reads = { me: Inputs["me"]; "spaces/list": Inputs["spaces"]["list"] };

export function request<K extends keyof Reads>(name: K, input: Reads[K]) {
  return wire(name, input);
}

export function inbox(raw: string, profile: string) {
  const me = unwrap<Outputs["me"]>(profile);
  const { current, spaces } = unwrap<Outputs["spaces"]["list"]>(raw);
  const space = spaces.find((s) => s.id === me.spaceId);
  if (!space || current.id !== space.id) throw Error("Missing space");
  const primary = current.bots.find((b) => b.id === me.primaryBotId);
  const bots = current.bots.filter((b) => b !== primary);
  const row = (bot: (typeof bots)[number]) => {
    const snippet = bot.preview.trim().split(/\s+/).slice(0, 40).join(" ");
    return {
      id: bot.id,
      name: bot.name,
      preview: snippet || bot.title || "No messages yet",
      unread: !!bot.unread,
      muted: bot.isOwner === true && !bot.notifyOnFinish,
      avatar: characterById(bot.avatarCharacter).id,
      updatedAt: snippet ? bot.updatedAt : null,
      status: bot.status ?? "",
      working: isWorkingStatus(bot.status),
    };
  };
  return JSON.stringify({
    primary: primary ? row(primary) : null,
    sections: groupBotsForSidebar(bots, space.botSections, () => true, {
      keepEmpty: true,
      directMessages: space.directMessages,
    }).map((group) => ({
      id: group.key,
      title: group.title,
      rows: group.bots.map(row),
    })),
  });
}
