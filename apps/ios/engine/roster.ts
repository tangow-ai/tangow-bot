import type { InferContractRouterOutputs } from "@orpc/contract";
import type { appContract, SpaceBot, SpaceGroup } from "@tangow/contracts";

type Current = InferContractRouterOutputs<typeof appContract>["spaces"]["list"]["current"];
export type Bot = SpaceBot & Partial<Current["bots"][number]>;
export type Group = SpaceGroup & Partial<Current["groups"][number]>;

/** Who is signed in, and the bots and groups the inbox last listed for them. */
export const roster = {
  name: undefined as string | undefined,
  viewer: undefined as string | undefined,
  bots: new Map<string, Bot>(),
  groups: new Map<string, Group>(),
};

/** At most two. Whole characters: Swift refuses half an emoji, and the inbox with it. */
export const initials = (name?: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .flatMap((word) => [...word].slice(0, 1))
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

export const waitingRows = new Map<string, { id: string; group: boolean; key: string }>();
