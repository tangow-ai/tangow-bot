import { threadTimeMarkerLabel } from "@tangow/core";
import type { ReactNode } from "react";
import type { t as translate } from "../../lib/i18n";
import { dateLocaleForUi, useI18n } from "../../lib/i18n";

import { NativeMenu } from "../native-menu";

type Pile = { name: string; versions: { id: string; createdAt: string }[] };

/** A pile's versions as pickable rows, numbered and dated, newest first. */
export function libraryVersionOptions(entry: Pile, t: typeof translate) {
  const total = entry.versions.length;
  // Numbered as on web: two versions saved the same minute would otherwise read the same.
  return entry.versions.map((version, index) => ({
    value: version.id,
    label: `${t("v{n}", { n: total - index })} · ${threadTimeMarkerLabel(version.createdAt, {
      locale: dateLocaleForUi(),
      today: t("Today"),
      yesterday: t("Yesterday"),
      withTime: true,
    })}`,
  }));
}

/** Lists a pile's versions, numbered and dated, newest first, with the one on screen checked. */
export function LibraryVersionMenu({
  entry,
  shown,
  round,
  onSelect,
  children,
}: {
  entry: Pile;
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
      options={libraryVersionOptions(entry, t)}
      selected={shown}
      onSelect={onSelect}
    >
      {children}
    </NativeMenu>
  );
}
