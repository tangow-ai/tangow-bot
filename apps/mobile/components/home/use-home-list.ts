import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutAnimationConfig } from "react-native";
import { LayoutAnimation } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useI18n } from "../../lib/i18n";
import type { InboxSpaceItem } from "../../lib/inbox-spaces";
import { applyCollapsedSections, spaceInboxItems } from "../../lib/inbox-spaces";
import { loadCollapsedSections, saveCollapsedSections } from "../../lib/section-collapse";
import { useInbox } from "./inbox-provider";

/** Rows settle with no overshoot and fade as they come and go; folding is occasional, so it stays under 300 ms. */
const FOLD: LayoutAnimationConfig = {
  duration: 250,
  create: { type: "easeOut", property: "opacity" },
  update: { type: "spring", springDamping: 1 },
  delete: { type: "easeOut", property: "opacity" },
};

/** The Home tab's rows: every space's sections (the selected space with its live lists), folded as this device left them. */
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

  const items = useMemo((): InboxSpaceItem[] => {
    const sidebarSpaces =
      spaces.length > 0
        ? spaces.map((space) =>
            space.id === me?.spaceId ? { ...space, bots, groups, botSections } : space,
          )
        : me
          ? [
              {
                id: me.spaceId,
                name: t("Personal"),
                isDefault: true,
                hasContent: true,
                bots,
                groups,
                botSections,
              },
            ]
          : [];
    return spaceInboxItems(sidebarSpaces, me?.primaryBotId);
  }, [bots, botSections, groups, locale, me, spaces]);

  const listData = useMemo(() => applyCollapsedSections(items, collapsed), [items, collapsed]);

  return { listData, toggleSection };
}
