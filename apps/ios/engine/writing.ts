import type { InferContractRouterInputs } from "@orpc/contract";
import type { AgentSkillCatalogEntry, appContract, LinkPreviewDraft } from "@tangow/contracts";
import {
  acceptPreviewThumbnail,
  COMPOSER_LINK_PREVIEW_DEBOUNCE_MS,
  composerLinkPreviewTrigger,
  inferComposerChange,
  linkMentionCandidates,
  mentionQueryAt,
  previewSiteInitial,
  previewSiteLabel,
  SLASH_ACTIONS,
  sanitizePreviewTitle,
  slashSkillOptions,
  truncateSlashDescription,
} from "@tangow/core";
import { t } from "./text.js";
import { unwrap, wire } from "./wire.js";

type Inputs = InferContractRouterInputs<typeof appContract>;

export function slash(raw: string, text: string, shared: boolean, caret: number) {
  const match = /^\/([^\n]*)$/.exec(text);
  if (!match || (caret >= 0 && mentionQueryAt(text, caret))) return "[]";
  const query = match[1]!.trim().toLowerCase();
  const skills = slashSkillOptions(unwrap<AgentSkillCatalogEntry[]>(raw), query);
  return JSON.stringify([
    ...skills.map(({ id, name, description }) => ({
      id: "skill:" + id,
      name,
      detail: truncateSlashDescription(description),
    })),
    ...SLASH_ACTIONS.flatMap(({ id, label }) => {
      if (shared && id === "chat-settings") return [];
      const name =
        id === "chat-settings"
          ? t("Chat Settings")
          : id === "settings-general"
            ? t("Settings: General")
            : t("Settings: Usage");
      return [label, name].some((s) => s.toLowerCase().includes(query))
        ? [{ id, name, action: id }]
        : [];
    }),
  ]);
}

export function linkChange(previous: string, next: string, current: string) {
  const url =
    current && linkMentionCandidates(next)[0]?.url === current
      ? current
      : composerLinkPreviewTrigger(previous, next, inferComposerChange(previous, next));
  return JSON.stringify({ url, delay: COMPOSER_LINK_PREVIEW_DEBOUNCE_MS, empty: !next.trim() });
}

export function previewRequest(threadId: string, url: string) {
  return wire("links/preview", { threadId, url } satisfies Inputs["links"]["preview"]);
}

export function previewResult(url: string, raw: string) {
  const draft = unwrap<LinkPreviewDraft | null>(raw);
  const title = draft?.title && sanitizePreviewTitle(draft.title);
  const thumbnail = acceptPreviewThumbnail(draft?.thumbnail);
  return JSON.stringify(
    title || thumbnail
      ? {
          title,
          thumbnail,
          initial: previewSiteInitial(url),
          site: previewSiteLabel(url),
          fit: draft?.thumbnailFit === "contain",
        }
      : null,
  );
}

export function removeCard(messageId: string) {
  return wire("messages/removeLinkPreview", {
    messageId,
  } satisfies Inputs["messages"]["removeLinkPreview"]);
}
