import type { AgentSkillCatalogEntry } from "@tangow/contracts";
import type { ComposerMention } from "@tangow/core";
import {
  caretAfterEdit,
  insertMentionToken,
  mentionChipKey,
  mentionQueryAt,
  mentionsInDraft,
  SLASH_ACTIONS,
  skillInDraft,
  slashSkillOptions as slashSkills,
} from "@tangow/core";
import type { Ref } from "react";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { TextInput } from "react-native";
import { AccessibilityInfo } from "react-native";
import { blockText } from "./api";
import { useI18n } from "./i18n";
import { useComposerDictation } from "./use-composer-dictation";
import { useComposerLinkPreview } from "./use-composer-link-preview";
import { useImagePaste } from "./use-image-paste";
import { useSmartReply } from "./use-smart-reply";

/** What `send` takes from the composer at the tap, to send and to bring back if sending fails. */
export type ComposerContent = {
  draft: string;
  selectedMentions: ComposerMention[];
  selectedSkill: AgentSkillCatalogEntry | null;
  /** The person had taken the link preview off. */
  withoutLinkPreview: boolean;
};

export type ComposerHandle = { load: (text: string) => void; prefill: (text: string) => void };

export type ThreadComposerOptions = {
  ref: Ref<ComposerHandle>;
  threadKey: string | undefined;
  threadId: string | undefined;
  mentionTargets: ComposerMention[];
  agentSkills: AgentSkillCatalogEntry[];
  shared: boolean;
  onImagePaste: Parameters<typeof useImagePaste>[2];
  smartReply: Omit<Parameters<typeof useSmartReply>[1], "dictating">;
};

/**
 * The thread composer's state: what the person is writing, the pickers, focus, dictation, the link
 * preview and Smart Reply. `Thread` loads a message to edit through `ref`.
 */
export function useThreadComposer({
  ref,
  threadKey,
  threadId,
  mentionTargets,
  agentSkills,
  shared,
  smartReply,
  onImagePaste,
}: ThreadComposerOptions) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  /** The draft as the field holds it, which a selection event may report before a re-render. */
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  /** The `@query` being typed: where its `@` sits, and the caret after it. */
  const [mentionRange, setMentionRange] = useState<{ start: number; caret: number } | null>(null);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [selectedMentions, setSelectedMentions] = useState<ComposerMention[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<AgentSkillCatalogEntry | null>(null);
  const [focused, setFocused] = useState(false);
  const textInputRef = useRef<TextInput>(null);
  const linkPreview = useComposerLinkPreview(draft, threadId);

  const mentionOptions = useMemo(() => {
    if (mentionQuery === null || mentionTargets.length === 0) return [];
    const query = mentionQuery.trim().toLowerCase();
    return mentionTargets
      .filter((target) => !query || target.name.toLowerCase().startsWith(query))
      .slice(0, 10);
  }, [mentionTargets, mentionQuery]);
  const slashQueryNormalized = slashQuery?.trim().toLowerCase() ?? null;
  const slashSkillOptions =
    slashQuery !== null && mentionQuery === null ? slashSkills(agentSkills, slashQuery) : [];
  const slashActionOptions =
    slashQuery !== null && mentionQuery === null
      ? SLASH_ACTIONS.filter((action) => {
          // A shared bot's settings are its owner's.
          if (shared && action.id === "chat-settings") return false;
          if (!slashQueryNormalized) return true;
          const label = t(action.label);
          return (
            action.label.toLowerCase().includes(slashQueryNormalized) ||
            label.toLowerCase().includes(slashQueryNormalized)
          );
        })
      : [];

  // An iOS multiline field set to "" from JS keeps the height of its last text, so a
  // long message left the composer tall after sending; clearing it natively shrinks it.
  function clear() {
    linkPreview.controller.reset();
    setDraft("");
    textInputRef.current?.clear();
    setMentionQuery(null);
    setMentionRange(null);
    setSlashQuery(null);
    setSelectedSkill(null);
    setSelectedMentions([]);
  }

  useEffect(clear, [threadKey]);

  useImperativeHandle(ref, () => ({
    prefill(text) {
      // A widget can bring a request into the chat, but the person's own words stay.
      if (text) setDraft((current) => (current ? `${current}\n${text}` : text));
      textInputRef.current?.focus();
    },
    load(text) {
      setDraft(text);
      // Only what the edited message still names stays picked.
      setSelectedMentions(mentionsInDraft(text, selectedMentions));
      setSelectedSkill(skillInDraft(text, selectedSkill));
      setMentionQuery(null);
      setMentionRange(null);
      setSlashQuery(null);
    },
  }));

  /**
   * A picked skill or mention lives as long as its token text: editing it away drops it. The
   * caret is read off the edit itself, since iOS reports the selection after the text.
   */
  function updateDraft(value: string) {
    const caret = caretAfterEdit(draft, value);
    setDraft(value);
    latestDraft.current = value;
    const mentions = mentionsInDraft(value, selectedMentions);
    if (mentions.length !== selectedMentions.length) setSelectedMentions(mentions);
    const skill = skillInDraft(value, selectedSkill);
    if (skill !== selectedSkill) setSelectedSkill(skill);
    const mention = mentionQueryAt(value, caret, mentions);
    setMentionQuery(mention?.query ?? null);
    setMentionRange(mention ? { start: mention.start, caret } : null);
    const slashMatch = skill === null ? /^\/([^\n]*)$/.exec(value) : null;
    setSlashQuery(slashMatch ? (slashMatch[1] ?? "") : null);
  }

  /** Moving the caret moves the `@` picker with it: it shows for a query right before the caret. */
  function trackSelection({ start, end }: { start: number; end: number }) {
    const mention =
      start === end ? mentionQueryAt(latestDraft.current, start, selectedMentions) : null;
    setMentionQuery(mention?.query ?? null);
    setMentionRange(mention ? { start: mention.start, caret: start } : null);
  }

  function placeCaret(caret: number) {
    requestAnimationFrame(() => textInputRef.current?.setSelection(caret, caret));
  }

  function insertMention(mention: ComposerMention) {
    const range = mentionRange ?? { start: draft.length, caret: draft.length };
    const next = insertMentionToken(draft, range.start, range.caret, mention.name);
    setDraft(next.draft);
    setMentionQuery(null);
    setMentionRange(null);
    setSelectedMentions((current) =>
      current.some((selected) => mentionChipKey(selected) === mentionChipKey(mention))
        ? current
        : [...current, mention],
    );
    placeCaret(next.caret);
  }

  function insertSkill(skill: AgentSkillCatalogEntry) {
    const next = `/${skill.name} `;
    setSelectedSkill(skill);
    setDraft(next);
    setSlashQuery(null);
    placeCaret(next.length);
  }

  // Entering dictation closes and disables both pickers — a draft starting
  // with "@" or "/" must not stay tappable while the field is read-only.
  const closePickers = useCallback(() => {
    setMentionQuery(null);
    setSlashQuery(null);
  }, []);
  const { rows } = smartReply;
  const recentWriting = useCallback(
    () =>
      rows
        .flatMap((row) =>
          row.item.kind === "message" && row.item.role === "user" && !row.item.agent
            ? [row.item]
            : [],
        )
        .slice(-8)
        .map((message) => blockText(message)),
    [rows],
  );
  const dictation = useComposerDictation({
    draft,
    setDraft,
    threadKey,
    closePickers,
    recentWriting,
  });

  useEffect(() => {
    if (dictation.dictating) AccessibilityInfo.announceForAccessibility(t("Dictating"));
  }, [dictation.dictating, t]);

  const onInputLayout = useImagePaste(
    textInputRef,
    Boolean(threadKey) && !dictation.dictating,
    onImagePaste,
  );
  const releaseSmartReply = useSmartReply(textInputRef, {
    ...smartReply,
    dictating: dictation.dictating,
  });

  function insertDictation() {
    const caret = draft.length;
    dictation.insert();
    requestAnimationFrame(() => {
      textInputRef.current?.focus();
      textInputRef.current?.setSelection(caret, caret);
    });
  }

  return {
    draft,
    selectedMentions,
    selectedSkill,
    mentionOptions,
    slashSkillOptions,
    slashActionOptions,
    focused,
    setFocused,
    textInputRef,
    onInputLayout,
    linkPreview,
    dictation,
    releaseSmartReply,
    updateDraft,
    trackSelection,
    insertMention,
    insertSkill,
    insertDictation,
    clear,
    content: (): ComposerContent => ({
      draft,
      selectedMentions,
      selectedSkill,
      withoutLinkPreview: linkPreview.controller.isRemoved(),
    }),
    restore(content: ComposerContent) {
      setDraft(content.draft);
      // The person had taken the link preview off: the draft comes back without it.
      if (content.withoutLinkPreview) linkPreview.controller.remove();
      setSelectedMentions(content.selectedMentions);
      setSelectedSkill(content.selectedSkill);
    },
  };
}
