import type {
  BotSecretDestination,
  VaultBots,
  VaultItem,
  VaultList,
  VaultRecordDetail,
  VaultRecordKind,
  VaultRecordSummary,
} from "@tangow/contracts";
import { siteOrigin } from "./bot-sharing.js";
import { previewSiteInitial } from "./link-preview.js";

export type VaultEntryKind = "api" | "login";
export type VaultFilter = "all" | VaultEntryKind | VaultRecordKind;
type VaultAuth = BotSecretDestination["auth"];
export type VaultApiAuthType = Exclude<VaultAuth["type"], "login">;

export const maxVaultSites = 5;
export const maxVaultInstructions = 500;

export function vaultItemTitle(item: BotSecretDestination): string {
  return item.auth.type === "login" ? new URL(item.origin).host : item.name;
}

export function vaultLoginSubtitle(item: BotSecretDestination): string {
  return item.auth.type === "login" ? item.auth.username || item.name : "";
}

export function vaultAuthField(auth?: VaultAuth): string {
  if (auth?.type === "header") return auth.name;
  return auth?.type === "basic" || auth?.type === "login" ? (auth.username ?? "") : "";
}

export function vaultFormAuth(
  type: VaultAuth["type"],
  field: string,
  initial?: VaultAuth,
): VaultAuth {
  if (initial?.type === type && field === vaultAuthField(initial)) return initial;
  const text = field.trim();
  switch (type) {
    case "login":
      return { type, username: text || undefined };
    case "basic":
      return { type, username: text };
    case "header":
      return { type, name: text };
    case "bearer":
      return { type };
  }
}

export function vaultNeedsNewValue(
  item: VaultItem,
  origin: string,
  otherOrigins: readonly string[],
  auth: VaultAuth,
): boolean {
  return (
    item.origin !== origin ||
    item.otherOrigins.length !== otherOrigins.length ||
    item.otherOrigins.some((site) => !otherOrigins.includes(site)) ||
    (item.auth.type !== "login" &&
      (item.auth.type !== auth.type || vaultAuthField(item.auth) !== vaultAuthField(auth)))
  );
}

export function vaultInstructionsChange(item: VaultItem | null, instructions: string) {
  const text = instructions.trim();
  if (!item) return text || undefined;
  if (instructions === (item.instructions ?? "") || text === item.instructions) return undefined;
  return text || null;
}

export function vaultTypeView(
  vault: VaultList,
  records: readonly VaultRecordSummary[],
  query: string,
  type: VaultFilter,
) {
  const found = filterVault(vault, query);
  const search = query.trim().toLowerCase();
  const matchingRecords = records.filter((record) =>
    [record.label.toLowerCase(), record.kind === "card" ? record.last4 : ""]
      .join(" ")
      .includes(search),
  );
  const cards = matchingRecords.filter((record) => record.kind === "card").length;
  const items = [...found.mine, ...found.shared];
  const logins = items.filter((item) => item.auth.type === "login").length;
  const hasLogins = vault.mine.some((item) => item.auth.type === "login");
  const hasCards = records.some((record) => record.kind === "card");
  const hasContacts = records.some((record) => record.kind === "contact");
  const available = {
    all: true,
    api: true,
    login: hasLogins,
    card: hasCards,
    contact: hasContacts,
  };
  const filter = available[type] ? type : "all";
  const matches = (item: BotSecretDestination) =>
    (item.auth.type === "login" ? "login" : "api") === filter;
  return {
    hasLogins,
    hasCards,
    hasContacts,
    filter,
    counts: {
      all: items.length + matchingRecords.length,
      api: items.length - logins,
      login: logins,
      card: cards,
      contact: matchingRecords.length - cards,
    },
    records:
      filter === "all"
        ? matchingRecords
        : matchingRecords.filter((record) => record.kind === filter),
    visible:
      filter === "all"
        ? found
        : {
            mine: found.mine.filter(matches),
            shared: found.shared.filter(matches),
          },
  };
}

export function filterVault(vault: VaultList, query: string): VaultList {
  const search = query.trim().toLowerCase();
  if (!search) return vault;

  const matches = (...fields: string[]) => fields.join(" ").toLowerCase().includes(search);

  return {
    mine: vault.mine.filter((item) =>
      matches(
        item.name,
        new URL(item.origin).host,
        ...item.otherOrigins.map((site) => new URL(site).host),
        item.auth.type === "login" ? (item.auth.username ?? "") : "",
      ),
    ),
    shared: vault.shared.filter((item) =>
      matches(item.name, new URL(item.origin).host, item.ownerName),
    ),
  };
}

export function vaultInitial(item: BotSecretDestination): string {
  return previewSiteInitial(item.origin.replace("://api.", "://"));
}

export function vaultBotLabel(
  selection: VaultBots,
  bots: ReadonlyArray<{ id: string; name: string }> | null,
  labels: { all: string; none: string; selected: string },
): string {
  if (selection === "all") return labels.all;
  if (selection.length === 0) return labels.none;
  if (!bots) return labels.selected;
  return (
    bots
      .filter((bot) => selection.includes(bot.id))
      .map((bot) => bot.name)
      .join(", ") || labels.none
  );
}

export function loginSiteOrigin(site: string): string | null {
  try {
    const url = new URL(siteOrigin(site));
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function vaultRecordDraft(kind: VaultRecordKind, item?: VaultRecordDetail) {
  return kind === "card"
    ? {
        kind,
        number: "",
        expiry: item?.kind === "card" ? item.expiry : "",
        holder: item?.kind === "card" ? (item.holder ?? "") : "",
        nickname: item?.kind === "card" ? (item.nickname ?? "") : "",
        billingAddress: item?.kind === "card" ? (item.billingAddress ?? "") : "",
      }
    : {
        kind,
        fullName: item?.kind === "contact" ? item.fullName : "",
        email: item?.kind === "contact" ? item.email : "",
        phone: item?.kind === "contact" ? item.phone : "",
        address: item?.kind === "contact" ? (item.address ?? "") : "",
      };
}

export function vaultRecordReady(draft: ReturnType<typeof vaultRecordDraft>, editing: boolean) {
  return draft.kind === "card"
    ? Boolean((editing || draft.number.trim()) && draft.expiry.trim())
    : Boolean(draft.fullName.trim() && draft.email.trim() && draft.phone.trim());
}

export function maskedVaultCard(last4: string): string {
  return `•••• ${last4}`;
}
