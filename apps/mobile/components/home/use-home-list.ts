import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutAnimationConfig } from "react-native";
import { LayoutAnimation } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useI18n } from "../../lib/i18n";
import type { InboxSpace } from "../../lib/inbox-spaces";
import { applyCollapsedSections, spaceHasUnread, spaceInboxItems } from "../../lib/inbox-spaces";
import { loadCollapsedSections, saveCollapsedSections } from "../../lib/section-collapse";
import { useInbox } from "./inbox-provider";

/** Rows settle with no overshoot and fade as they come and go; folding is occasional, so it stays under 300 ms. */
const FOLD: LayoutAnimationConfig = {
  duration: 250,
  create: { type: "easeOut", property: "opacity" },
  update: { type: "spring", springDamping: 1 },
  delete: { type: "easeOut", property: "opacity" },
};

/** A space as the Home header's page dots show it. */
export type HomeSpacePage = { id: string; name: string; unread: boolean };

/** The Home tab: the current space's rows, folded as this device left them, and every space as a page. */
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

  // The current space carries the live lists; the others come from the spaces snapshot.
  const space = useMemo((): InboxSpace | undefined => {
    if (!me) return undefined;
    const listed = spaces.find((candidate) => candidate.id === me.spaceId);
    return listed
      ? { ...listed, bots, groups, botSections }
      : {
          id: me.spaceId,
          name: t("Personal"),
          isDefault: true,
          hasContent: true,
          bots,
          groups,
          botSections,
        };
  }, [bots, botSections, groups, locale, me, spaces]);

  const pages = useMemo(
    (): HomeSpacePage[] =>
      spaces.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        unread: candidate.id !== me?.spaceId && spaceHasUnread(candidate, me?.primaryBotId),
      })),
    [me, spaces],
  );

  const items = useMemo(
    () => (space ? spaceInboxItems(space, me?.primaryBotId) : []),
    [me?.primaryBotId, space],
  );
  const listData = useMemo(() => applyCollapsedSections(items, collapsed), [items, collapsed]);

  return { space, pages, listData, toggleSection };
}
