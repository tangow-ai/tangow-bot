import type { BotSecretDestination, VaultBots, VaultItem, VaultList } from "@tangow/contracts";
import { siteOrigin } from "./bot-sharing.js";
import { previewSiteInitial } from "./link-preview.js";

export type VaultEntryKind = "api" | "login";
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

export function vaultTypeView(vault: VaultList, query: string, type: "all" | VaultEntryKind) {
  const found = filterVault(vault, query);
  const items = [...found.mine, ...found.shared];
  const logins = items.filter((item) => item.auth.type === "login").length;
  const hasLogins = vault.mine.some((item) => item.auth.type === "login");
  const matches = (item: BotSecretDestination) =>
    (item.auth.type === "login" ? "login" : "api") === type;
  return {
    hasLogins,
    counts: { all: items.length, api: items.length - logins, login: logins },
    visible:
      type === "all"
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
