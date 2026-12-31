import type { AgentSkillCatalogEntry } from "@tangow/contracts";
import type { ComposerMention } from "@tangow/core";
import { mentionChipKey } from "@tangow/core";

/** The composer's text, with the mentions and skill picked in it. */
export interface DraftContent {
  draft: string;
  mentions: ComposerMention[];
  skill: AgentSkillCatalogEntry | null;
}

/** A message that did not leave goes ahead of what was written since, which stays. */
export function prependDraft(unsent: string, current: string): string {
  return current.trim() ? `${unsent.trimEnd()}\n\n${current}` : unsent;
}

export function prependMentions(
  unsent: readonly ComposerMention[],
  current: readonly ComposerMention[],
): ComposerMention[] {
  const keys = new Set(unsent.map(mentionChipKey));
  return [...unsent, ...current.filter((mention) => !keys.has(mentionChipKey(mention)))];
}
