import type { AgentSecret, SpaceMembers, VaultList, VaultRecordSummary } from "@tangow/contracts";
import type { MobileBot, MobileSpaceNavigation } from "./api";
import { rpc } from "./api";
import { readViewer } from "./bot-page";

export type VaultScreen = {
  vault: VaultList;
  records: VaultRecordSummary[];
  environmentSecrets: AgentSecret[];
  canManageEnvironmentSecrets: boolean;
  space: { id: string; name: string };
  people: SpaceMembers["members"];
};

function ownsActiveSpace(navigation: MobileSpaceNavigation) {
  return navigation.spaces.some(
    (space) => space.id === navigation.current.id && space.canRename === true,
  );
}

/** The active space and its other members, the people a key can be shared with. */
export async function readSpacePeople(): Promise<
  Omit<VaultScreen, "vault" | "records" | "environmentSecrets">
> {
  const [navigation, me] = await Promise.all([
    rpc<MobileSpaceNavigation>("spaces/list"),
    readViewer(),
  ]);
  const space = { id: navigation.current.id, name: navigation.current.name };
  const view = await rpc<SpaceMembers>("spaces/members", { spaceId: space.id });
  return {
    space,
    canManageEnvironmentSecrets: ownsActiveSpace(navigation),
    people: view.members.filter((member) => member.userId !== me.userId),
  };
}

/** The person's keys, the keys shared with them, and the other members a key can be shared with. */
export async function readVaultScreen(): Promise<VaultScreen> {
  const [vault, records, others] = await Promise.all([
    rpc<VaultList>("vault/list"),
    rpc<VaultRecordSummary[]>("vaultRecords/list"),
    readSpacePeople(),
  ]);
  const environmentSecrets = others.canManageEnvironmentSecrets
    ? await rpc<AgentSecret[]>("agentSecrets/list")
    : [];
  return { vault, records, environmentSecrets, ...others };
}

export async function readEnvironmentSecretEditor(name?: string) {
  const navigation = await rpc<MobileSpaceNavigation>("spaces/list");
  if (!ownsActiveSpace(navigation)) throw new Error("Space owner required");
  const bots = navigation.current.bots.filter((bot) => !bot.archivedAt);
  if (!name) return { bots, item: undefined };
  const secrets = await rpc<AgentSecret[]>("agentSecrets/list");
  const item = secrets.find((secret) => secret.name === name);
  if (!item) throw new Error("Environment secret not found");
  return { bots, item };
}

export async function readVaultBots() {
  const bots = await rpc<MobileBot[]>("bots/list");
  return bots.filter((bot) => bot.isOwner && !bot.archivedAt);
}

export async function readVaultContacts() {
  const records = await rpc<VaultRecordSummary[]>("vaultRecords/list");
  return records.filter((record) => record.kind === "contact");
}
