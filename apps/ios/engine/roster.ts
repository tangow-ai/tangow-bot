import type { InferContractRouterOutputs } from "@orpc/contract";
import type { appContract } from "@tangow/contracts";

type Current = InferContractRouterOutputs<typeof appContract>["spaces"]["list"]["current"];
export type Bot = Current["bots"][number];
export type Group = Current["groups"][number];

/** Who is signed in, and the bots and groups the inbox last listed for them. */
export const roster = {
  viewer: undefined as string | undefined,
  bots: new Map<string, Bot>(),
  groups: new Map<string, Group>(),
};
