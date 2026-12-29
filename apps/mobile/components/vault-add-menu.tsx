import type { VaultEntryKind } from "@tangow/core";
import { sizes } from "@tangow/ui-tokens";
import { Text } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { NativeMenu } from "./native-menu";

export function VaultAddMenu({ onAdd }: { onAdd: (kind: VaultEntryKind) => void }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  return (
    <NativeMenu
      compact
      actions={[
        { label: t("API key"), systemImage: "key", onPress: () => onAdd("api") },
        { label: t("Login"), systemImage: "lock", onPress: () => onAdd("login") },
      ]}
      accessibilityLabel={t("Add")}
      style={{ minHeight: sizes.mobileStack, paddingHorizontal: 12, justifyContent: "center" }}
    >
      <Text style={{ color: tokens.foreground, ...nativeTextStyle("body") }}>{t("Add")}</Text>
    </NativeMenu>
  );
}
