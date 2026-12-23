import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";
import { groupBotsForSidebar } from "@tangow/core";

type Inputs = InferContractRouterInputs<typeof appContract>;
type Outputs = InferContractRouterOutputs<typeof appContract>;
type Reads = { me: Inputs["me"]; "spaces/list": Inputs["spaces"]["list"] };

export function request<K extends keyof Reads>(name: K, input: Reads[K]) {
  return JSON.stringify({ path: `rpc/${name}`, body: JSON.stringify({ json: input ?? {} }) });
}

function unwrap<T>(raw: string): T {
  const { json, meta } = JSON.parse(raw);
  if (meta && Object.keys(meta).length) throw Error("Unsupported metadata");
  return json;
}

export function inbox(raw: string, profile: string) {
  const me = unwrap<Outputs["me"]>(profile);
  const { current, spaces } = unwrap<Outputs["spaces"]["list"]>(raw);
  const space = spaces.find((s) => s.id === me.spaceId);
  if (!space || current.id !== space.id) throw Error("Missing space");
  const bots = current.bots.filter((b) => b.id !== me.primaryBotId);
  return JSON.stringify(
    groupBotsForSidebar(bots, space.botSections, () => true, {
      keepEmpty: true,
      directMessages: space.directMessages,
    }).map((group) => ({
      id: group.key,
      title: group.title,
      rows: group.bots.map((bot) => {
        const snippet = bot.preview.trim().split(/\s+/).slice(0, 40).join(" ");
        return {
          id: bot.id,
          name: bot.name,
          preview: snippet || bot.title || "No messages yet",
          unread: !!bot.unread,
          muted: bot.isOwner === true && !bot.notifyOnFinish,
          avatar: bot.avatarCharacter || "scout",
          updatedAt: snippet ? bot.updatedAt : null,
        };
      }),
    })),
  );
}
