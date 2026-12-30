import {
  DropdownMenu,
  DropdownMenuItem,
  Host,
  RNHostView,
  Text,
  TextButton,
} from "@expo/ui/jetpack-compose";
import type { VaultRecordKind } from "@tangow/contracts";
import type { VaultEntryKind } from "@tangow/core";
import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { useMobileTokens, useResolvedAppearance } from "../lib/native";
import { NativeSymbol } from "./native-symbol";

export function VaultAddMenu({
  onAdd,
  canManageEnvironmentSecrets,
}: {
  onAdd: (kind: VaultEntryKind | VaultRecordKind | "environment") => void;
  canManageEnvironmentSecrets: boolean;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const [open, setOpen] = useState(false);
  return (
    <Host matchContents colorScheme={scheme}>
      <DropdownMenu expanded={open} onDismissRequest={() => setOpen(false)}>
        <DropdownMenu.Trigger>
          <TextButton onClick={() => setOpen(true)}>
            <Text color={tokens.foreground}>{t("Add")}</Text>
          </TextButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {(
            [
              { kind: "api", label: t("API key"), icon: "key" },
              { kind: "login", label: t("Login"), icon: "lock-closed" },
              { kind: "card", label: t("Card"), icon: "card" },
              { kind: "contact", label: t("Contact details"), icon: "person" },
              ...(canManageEnvironmentSecrets
                ? [
                    {
                      kind: "environment",
                      label: t("Environment secret"),
                      icon: "terminal",
                    } as const,
                  ]
                : []),
            ] as const
          ).map(({ kind, label, icon }) => (
            <DropdownMenuItem
              key={kind}
              onClick={() => {
                setOpen(false);
                onAdd(kind);
              }}
            >
              <DropdownMenuItem.LeadingIcon>
                <RNHostView matchContents>
                  <NativeSymbol ios={icon} android={icon} />
                </RNHostView>
              </DropdownMenuItem.LeadingIcon>
              <DropdownMenuItem.Text>
                <Text>{label}</Text>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  );
}
