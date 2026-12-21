import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutAnimationConfig } from "react-native";
import { LayoutAnimation } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { ALL_SPACES_VIEW_KEY, spaceFold } from "../../lib/all-spaces";
import { useI18n } from "../../lib/i18n";
import type { InboxBlock, InboxSpace } from "../../lib/inbox-spaces";
import {
  applyCollapsedSections,
  inboxBlocks,
  spaceHasUnread,
  spaceInboxItems,
} from "../../lib/inbox-spaces";
import { loadCollapsedSections, saveCollapsedSections } from "../../lib/section-collapse";
import { useInbox } from "./inbox-provider";

/** Rows settle with no overshoot and fade as they come and go; folding is occasional, so it stays under 300 ms. */
const FOLD: LayoutAnimationConfig = {
  duration: 250,
  create: { type: "easeOut", property: "opacity" },
  update: { type: "spring", springDamping: 1 },
  delete: { type: "easeOut", property: "opacity" },
};

/** One page of Home: a space, as its dots show it and with its rows folded as this device left them. */
export type HomeSpacePage = {
  id: string;
  name: string;
  /**
   * A chat waits on the person in another space, or in any space in All spaces: marked in the space
   * menu, never on its dot.
   */
  unread: boolean;
  /** Folded under its name in All spaces; `news` says it hides a new chat. */
  fold: { folded: boolean; news: boolean };
  space: InboxSpace;
  /** Its sections, each a header over the card of its rows. */
  listData: InboxBlock[];
};

/**
 * The Home tab: one page per space, the current one on the live lists, the others on the spaces
 * snapshot. `toggleSection` also folds a whole space; the All spaces page, when Home was left on it,
 * is kept with the folds.
 */
export function useHomeList() {
  const { t, locale } = useI18n();
  const { bots, groups, botSections, spaces, me } = useInbox();
  const reducedMotion = useReducedMotion();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  useEffect(() => {
    void loadCollapsedSections().then((stored) => {
      // A fold made before the stored set arrived wins.
      setCollapsed((current) => new Set([...stored, ...current]));
    });
  }, []);

  const toggleSection = useCallback(
    (key: string) => {
      const next = new Set(collapsedRef.current);
      if (!next.delete(key)) next.add(key);
      if (!reducedMotion) LayoutAnimation.configureNext(FOLD);
      collapsedRef.current = next;
      setCollapsed(next);
      void saveCollapsedSections(next).catch(() => undefined);
    },
    [reducedMotion],
  );

  const pages = useMemo((): HomeSpacePage[] => {
    if (!me) return [];
    const live = { bots, groups, botSections };
    // A space missing from the snapshot still shows, alone, as the personal one.
    const listed: InboxSpace[] = spaces.some((candidate) => candidate.id === me.spaceId)
      ? spaces
      : [{ id: me.spaceId, name: t("Personal"), isDefault: true, hasContent: true, ...live }];
    return listed.map((candidate) => {
      const current = candidate.id === me.spaceId;
      const space = current ? { ...candidate, ...live } : candidate;
      return {
        id: space.id,
        name: space.name,
        unread:
          (!current || collapsed.has(ALL_SPACES_VIEW_KEY)) &&
          spaceHasUnread(space, me.primaryBotId),
        fold: spaceFold(space, collapsed, me.primaryBotId),
        space,
        listData: inboxBlocks(
          applyCollapsedSections(spaceInboxItems(space, me.primaryBotId), collapsed),
        ),
      };
    });
  }, [botSections, bots, collapsed, groups, locale, me, spaces]);

  // With one space there is nothing to list at once: the choice waits for a second one.
  const allSpaces = collapsed.has(ALL_SPACES_VIEW_KEY) && pages.length > 1;

  const showAllSpaces = useCallback(
    (all: boolean) => {
      if (collapsedRef.current.has(ALL_SPACES_VIEW_KEY) !== all) toggleSection(ALL_SPACES_VIEW_KEY);
    },
    [toggleSection],
  );

  return { pages, currentId: me?.spaceId, toggleSection, allSpaces, showAllSpaces };
}
