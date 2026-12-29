import type { BotSecretDestination, VaultBots, VaultList } from "@tangow/contracts";
import { siteOrigin } from "./bot-sharing.js";
import { previewSiteInitial } from "./link-preview.js";

export type VaultEntryKind = "api" | "login";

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
    mine: vault.mine.filter((item) => matches(item.name, new URL(item.origin).host)),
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
