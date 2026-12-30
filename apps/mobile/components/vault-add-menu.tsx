import type { VaultRecordKind } from "@tangow/contracts";
import type { VaultEntryKind } from "@tangow/core";
import { sizes } from "@tangow/ui-tokens";
import { Text } from "react-native";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { nativeTextStyle } from "../lib/typography";
import { NativeMenu } from "./native-menu";

export function VaultAddMenu({
  onAdd,
  canManageEnvironmentSecrets,
}: {
  onAdd: (kind: VaultEntryKind | VaultRecordKind | "environment") => void;
  canManageEnvironmentSecrets: boolean;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  return (
    <NativeMenu
      compact
      actions={[
        { label: t("API key"), systemImage: "key", onPress: () => onAdd("api") },
        { label: t("Login"), systemImage: "lock", onPress: () => onAdd("login") },
        { label: t("Card"), systemImage: "creditcard", onPress: () => onAdd("card") },
        {
          label: t("Contact details"),
          systemImage: "person.crop.rectangle",
          onPress: () => onAdd("contact"),
        },
        ...(canManageEnvironmentSecrets
          ? [
              {
                label: t("Environment secret"),
                systemImage: "terminal" as const,
                onPress: () => onAdd("environment"),
              },
            ]
          : []),
      ]}
      accessibilityLabel={t("Add")}
      style={{ minHeight: sizes.mobileStack, paddingHorizontal: 12, justifyContent: "center" }}
    >
      <Text style={{ color: tokens.foreground, ...nativeTextStyle("body") }}>{t("Add")}</Text>
    </NativeMenu>
  );
}
