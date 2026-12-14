import { useMemo } from "react";
import { useI18n } from "../../lib/i18n";
import type { InboxSpaceItem } from "../../lib/inbox-spaces";
import { spaceInboxItems } from "../../lib/inbox-spaces";
import { useInbox } from "./inbox-provider";

/** The Home tab's rows: every space's sections, the selected space with its live lists. */
export function useHomeList() {
  const { t, locale } = useI18n();
  const { bots, groups, botSections, spaces, me } = useInbox();
  const listData = useMemo((): InboxSpaceItem[] => {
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

  return { listData };
}
