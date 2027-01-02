import type { VoiceCatalogEntry } from "@tangow/contracts";
import { CLAUDE_CODE_PROVIDER } from "@tangow/contracts";
import type { MissingModelAccount } from "@tangow/core";

export type ProviderRow = "claude" | `model:${string}` | `voice:${string}`;

/** A provider pushed over the list at phone width: `key` names the row that opened it. */
export type ProviderDetail = { key: ProviderRow; title: string };

/** The row a model's missing account opens: the Claude sign-in, else its provider. */
export function providerDetailOf(
  { provider, name }: MissingModelAccount,
  unnamed: string,
): ProviderDetail {
  return {
    key: provider === CLAUDE_CODE_PROVIDER ? "claude" : `model:${provider}`,
    title: name ?? unnamed,
  };
}

/** The row that connects a voice mode service: the sign-in that opens it, else its voice key. */
export function liveVoiceDetailOf(
  id: string,
  { name, subscription }: Pick<NonNullable<VoiceCatalogEntry["live"]>, "name" | "subscription">,
): ProviderDetail {
  return { key: subscription ? `model:${subscription}` : `voice:${id}`, title: name };
}
