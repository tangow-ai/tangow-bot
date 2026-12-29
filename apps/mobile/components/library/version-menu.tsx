import { threadTimeMarkerLabel } from "@tangow/core";
import type { ReactNode } from "react";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";
import type { LibraryEntry } from "../../lib/library";
import { NativeMenu } from "../native-menu";

/** Lists a pile's versions, numbered and dated, newest first, with the one on screen checked. */
export function LibraryVersionMenu({
  entry,
  shown,
  round,
  onSelect,
  children,
}: {
  entry: LibraryEntry;
  shown: string;
  /** For a round trigger: the iOS menu settles back into a circle. */
  round?: boolean;
  onSelect: (versionId: string) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const total = entry.versions.length;
  const at = Math.max(
    0,
    entry.versions.findIndex((version) => version.id === shown),
  );
  return (
    <NativeMenu
      compact
      round={round}
      title={entry.name}
      accessibilityLabel={t("Version {n} of {total}", { n: total - at, total })}
      // Numbered as on web: two versions saved the same minute would otherwise read the same.
      options={entry.versions.map((version, index) => ({
        value: version.id,
        label: `${t("v{n}", { n: total - index })} · ${threadTimeMarkerLabel(version.createdAt, {
          locale: dateLocaleForUi(),
          today: t("Today"),
          yesterday: t("Yesterday"),
          withTime: true,
        })}`,
      }))}
      selected={shown}
      onSelect={onSelect}
    >
      {children}
    </NativeMenu>
  );
}
