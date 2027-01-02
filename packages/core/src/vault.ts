import type {
  AgentSecret,
  BotSecretDestination,
  VaultBots,
  VaultItem,
  VaultList,
  VaultRecordDetail,
  VaultRecordKind,
  VaultRecordSummary,
} from "@tangow/contracts";
import {
  isCurrentVaultExpiry,
  VaultCardExpiry,
  VaultCardSecurityCode,
  vaultCountryCodes,
} from "@tangow/contracts";
import { siteOrigin } from "./bot-sharing.js";
import { previewSiteInitial } from "./link-preview.js";

export type VaultEntryKind = "api" | "login";
export type VaultFilter = "all" | "environment" | VaultEntryKind | VaultRecordKind;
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
  environmentSecrets: readonly AgentSecret[],
) {
  const found = filterVault(vault, query);
  const search = query.trim().toLowerCase();
  const matchingRecords = records.filter((record) =>
    [record.label.toLowerCase(), record.kind === "card" ? record.last4 : ""]
      .join(" ")
      .includes(search),
  );
  const matchingSecrets = environmentSecrets.filter((item) =>
    item.name.toLowerCase().includes(search),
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
    environment: environmentSecrets.length > 0,
  };
  const filter = available[type] ? type : "all";
  const matches = (item: BotSecretDestination) =>
    (item.auth.type === "login" ? "login" : "api") === filter;
  return {
    hasLogins,
    hasCards,
    hasContacts,
    hasEnvironmentSecrets: available.environment,
    filter,
    counts: {
      all: items.length + matchingRecords.length + matchingSecrets.length,
      environment: matchingSecrets.length,
      api: items.length - logins,
      login: logins,
      card: cards,
      contact: matchingRecords.length - cards,
    },
    environmentSecrets: filter === "all" || filter === "environment" ? matchingSecrets : [],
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

export function sameVaultBots(first: VaultBots, second: VaultBots): boolean {
  if (first === "all" || second === "all") return first === second;
  return first.length === second.length && first.every((bot) => second.includes(bot));
}

export function keepHiddenVaultBots(
  selection: VaultBots,
  saved: VaultBots,
  visible: ReadonlyArray<{ id: string }>,
): VaultBots {
  if (selection === "all" || saved === "all") return selection;
  return [...selection, ...saved.filter((id) => !visible.some((bot) => bot.id === id))];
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
      .join(", ") || labels.selected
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
  const metadata = { instructions: item?.instructions ?? "", bots: item?.bots ?? ([] as string[]) };
  if (kind === "card") {
    const card = item?.kind === kind ? item : undefined;
    return {
      ...metadata,
      kind,
      number: "",
      securityCode: "",
      expiry: card?.expiry ?? "",
      holder: card?.holder ?? "",
      nickname: card?.nickname ?? "",
      billingContactId: card?.billingContactId ?? null,
    };
  }
  const contact = item?.kind === kind ? item : undefined;
  return {
    ...metadata,
    kind,
    fullName: contact?.fullName ?? "",
    label: contact?.contactLabel ?? "",
    address: contact?.address ?? "",
    addressLine2: contact?.addressLine2 ?? "",
    city: contact?.city ?? "",
    region: contact?.region ?? "",
    country: contact?.country ?? "",
    postalCode: contact?.postalCode ?? "",
    phones: contact?.phones?.length ? contact.phones : [""],
    emails: contact?.emails?.length ? contact.emails : [""],
  };
}

export function vaultRecordInput(draft: ReturnType<typeof vaultRecordDraft>) {
  return draft.kind === "card"
    ? { ...draft, number: draft.number.trim() }
    : {
        ...draft,
        phones: draft.phones.filter((value) => value.trim()),
        emails: draft.emails.filter((value) => value.trim()),
      };
}

export function vaultRecordReady(draft: ReturnType<typeof vaultRecordDraft>, editing: boolean) {
  return draft.kind === "card"
    ? Boolean((editing || draft.number.trim()) && draft.expiry.trim())
    : Boolean(draft.fullName.trim());
}

export function vaultSecurityCodeInvalid(code: string, requiresCode: boolean) {
  return (requiresCode || code !== "") && !VaultCardSecurityCode.safeParse(code).success;
}

export function vaultExpiryIssue(value: string, previous: string | undefined, now = new Date()) {
  const expiry = VaultCardExpiry.safeParse(value);
  if (!expiry.success) return "format";
  if (expiry.data !== previous && !isCurrentVaultExpiry(expiry.data, now)) return "expired";
  return null;
}

export function vaultCountries(locale: string) {
  const names = new Intl.DisplayNames(locale, { type: "region", localeMatcher: "lookup" });
  const collator = new Intl.Collator(locale);
  return vaultCountryCodes
    .map((value) => ({ value, label: names.of(value) ?? value }))
    .sort((a, b) => collator.compare(a.label, b.label));
}

export function vaultCountryName(code: string | undefined, locale: string) {
  return code
    ? new Intl.DisplayNames(locale, { type: "region", localeMatcher: "lookup" }).of(code)
    : undefined;
}

export function maskedVaultCard(last4: string): string {
  return `•••• ${last4}`;
}
